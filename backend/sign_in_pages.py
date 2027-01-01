"""Pages autour de la connexion : adresse à confirmer après l'inscription, connexion qui n'aboutit pas, compte exigé.

Chacune a sa propre adresse, et non celle du retour d'Auth0, dont le code ne sert qu'une fois : on peut donc les recharger.
Une seule langue à la fois : celle choisie sur la page, sinon sur la page d'accueil, sinon celle du navigateur.

Tant que l'adresse n'est pas confirmée, la session contient « pending » et jamais « user » : elle n'ouvre rien d'autre."""

from __future__ import annotations

import logging
import threading
import time
from html import escape

from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response

import account
import auth

CONFIRM, FAILED, OTHER, CHANGED = PATHS = ("/auth/confirm", "/auth/failed", "/auth/other", "/auth/password")
PAGES = {"unverified": CONFIRM, "failed": FAILED, "other": OTHER}  # selon SignInError.reason
# Envois du lien de confirmation, par personne, et des codes d'email_change.py. Gardés en mémoire : il n'y a qu'un processus.
WAIT_SECONDS, DAY_SECONDS, SENT_PER_DAY = 60, 24 * 3600, 5

log = logging.getLogger("uvicorn.error")
_sent: dict[str, list[float]] = {}
_lock = threading.Lock()

TEXTS = {
    "fr": {
        "languages": "Langue", "sign_in": "Se connecter", "sign_up": "Créer un compte",
        "footer": (("/terms.fr.html", "Conditions d'utilisation"),
                   ("/confidentialite.html", "Politique de confidentialité"),
                   ("/mentions-legales.html", "Mentions légales")),
        "confirm": "Confirmez votre adresse e-mail",
        "confirm_text": "Votre compte est créé. Ouvrez le lien envoyé à {email} pour l'activer.",
        "confirm_help": "Rien reçu ? Regardez dans les courriers indésirables.",
        "confirm_done": "J'ai confirmé mon adresse", "resend": "Renvoyer l'e-mail", "other_address": "Utiliser une autre adresse",
        "still": "Cette adresse n'est pas encore confirmée. Ouvrez le lien reçu, puis connectez-vous à nouveau.",
        "sent": "Demande envoyée. Le nouvel e-mail devrait arriver dans quelques minutes.",
        "wait": "Un e-mail a déjà été demandé. Attendez un peu avant d'en demander un autre.",
        "not_sent": "L'e-mail n'a pas pu être envoyé. Réessayez dans quelques minutes.",
        "failed": "La connexion n'a pas abouti",
        "failed_text": "Rien n'a été modifié. La page de connexion est peut-être restée ouverte trop longtemps.",
        "retry": "Réessayer",
        "other": "Ce n'est pas le même compte",
        "other_text": "Vous vous êtes identifié avec un autre compte que celui de votre session. Rien n'a été modifié.",
        "profile": "Retour au profil",
        "changed": "Votre mot de passe a changé",
        "changed_text": "Par sécurité, vous êtes déconnecté de tous vos appareils. Connectez-vous avec le nouveau mot de passe.",
        "changed_help": "Ce n'est pas vous ? Choisissez tout de suite un autre mot de passe : cliquez sur « Se connecter », puis "
                        "sur le lien de mot de passe oublié.",
        "required": "Authentification requise", "required_text": "Connectez-vous pour ouvrir cette page.",
    },
    "en": {
        "languages": "Language", "sign_in": "Sign in", "sign_up": "Create an account",
        "footer": (("/terms.en.html", "Terms of use"), ("/privacy.html", "Privacy policy"),
                   ("/legal-notice.html", "Legal notice")),
        "confirm": "Confirm your email address",
        "confirm_text": "Your account is created. Open the link sent to {email} to activate it.",
        "confirm_help": "Nothing received? Check your spam folder.",
        "confirm_done": "I've confirmed my address", "resend": "Send the email again", "other_address": "Use another address",
        "still": "This address is not confirmed yet. Open the link you received, then sign in again.",
        "sent": "Request sent. The new email should arrive within a few minutes.",
        "wait": "An email has already been requested. Wait a little before asking for another one.",
        "not_sent": "The email could not be sent. Try again in a few minutes.",
        "failed": "Sign-in did not complete",
        "failed_text": "Nothing was changed. The sign-in page may have stayed open for too long.",
        "retry": "Try again",
        "other": "This is not the same account",
        "other_text": "You signed in with a different account from the one in use. Nothing was changed.",
        "profile": "Back to the profile",
        "changed": "Your password has changed",
        "changed_text": "For your security, you have been signed out on all your devices. Sign in with the new password.",
        "changed_help": "Wasn't it you? Choose another password right away: click “Sign in”, then the forgotten password link.",
        "required": "Sign-in required", "required_text": "Sign in to open this page.",
    },
    "es": {
        "languages": "Idioma", "sign_in": "Iniciar sesión", "sign_up": "Crear una cuenta",
        "footer": (("/terms.es.html", "Condiciones de uso"), ("/privacidad.html", "Política de privacidad"),
                   ("/aviso-legal.html", "Aviso legal")),
        "confirm": "Confirme su correo electrónico",
        "confirm_text": "Su cuenta está creada. Abra el enlace enviado a {email} para activarla.",
        "confirm_help": "¿No ha recibido nada? Mire en la carpeta de correo no deseado.",
        "confirm_done": "Ya he confirmado mi dirección", "resend": "Volver a enviar el correo",
        "other_address": "Usar otra dirección",
        "still": "Esta dirección aún no está confirmada. Abra el enlace recibido y vuelva a iniciar sesión.",
        "sent": "Solicitud enviada. El nuevo correo debería llegar en unos minutos.",
        "wait": "Ya se ha solicitado un correo. Espere un poco antes de pedir otro.",
        "not_sent": "No se ha podido enviar el correo. Inténtelo de nuevo en unos minutos.",
        "failed": "No se ha podido iniciar sesión",
        "failed_text": "No se ha modificado nada. Puede que la página de inicio de sesión haya estado abierta demasiado tiempo.",
        "retry": "Reintentar",
        "other": "No es la misma cuenta",
        "other_text": "Se ha identificado con una cuenta distinta de la que está usando. No se ha modificado nada.",
        "profile": "Volver al perfil",
        "changed": "Su contraseña ha cambiado",
        "changed_text": "Por seguridad, se ha cerrado su sesión en todos sus dispositivos. Inicie sesión con la nueva contraseña.",
        "changed_help": "¿No ha sido usted? Elija otra contraseña de inmediato: pulse «Iniciar sesión» y después el enlace de "
                        "contraseña olvidada.",
        "required": "Autenticación necesaria", "required_text": "Inicie sesión para abrir esta página.",
    },
}


def browser_language(accepted: str) -> str:
    """Première langue du navigateur que l'on connaît, sinon l'anglais, comme pickLang() dans l'interface.
    Les moteurs de recherche n'en indiquent pas : ils lisent la version française."""
    if not accepted.strip():
        return "fr"
    asked = (item.strip()[:2].lower() for item in accepted.split(","))
    return next((lang for lang in asked if lang in auth.LANGUAGES), "en")


def language(request: Request) -> str:
    asked = request.query_params.get("lang")
    if asked in auth.LANGUAGES:
        return asked
    return request.scope.get("session", {}).get("lang") or browser_language(request.headers.get("accept-language", ""))


def _page(lang: str, title: str, body: str, status: int, switch: bool = True) -> HTMLResponse:
    """`title` et `body` sont du HTML : ce qui vient d'ailleurs doit déjà être passé par escape()."""
    text = TEXTS[lang]
    nav = "\n".join(
        f'<a href="?lang={code}" lang="{code}" hreflang="{code}"{" aria-current=\"page\"" if code == lang else ""}>'
        f'{code.upper()}</a>' for code in auth.LANGUAGES)
    footer = "\n".join(f'<a href="{path}">{name}</a>' for path, name in text["footer"])
    return HTMLResponse(f"""<!doctype html>
<html lang="{lang}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · tradingdata.fr</title>
<link rel="stylesheet" href="/home.css">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:title" content="tradingdata.fr">
<meta property="og:image" content="https://tradingdata.fr/share.png">
<meta name="twitter:card" content="summary_large_image">
<header><a href="/"><img class="brand" src="/logo.svg" alt="tradingdata.fr"></a>
{f'<nav aria-label="{text["languages"]}">{nav}</nav>' if switch else ""}</header>
<main><div class="intro">
<h1>{title}</h1>
{body}
</div></main>
<footer>{footer}</footer>
</html>
""", status_code=status, headers={"Cache-Control": "no-store"})


def required(request: Request, accounts: bool) -> HTMLResponse:
    """À la place d'une page réservée. Sans comptes, c'est ce que montre l'annulation de la fenêtre du navigateur."""
    lang = language(request)
    text = TEXTS[lang]
    sign_up = f'<a href="{auth.LOGIN}?lang={lang}&amp;signup=1">{text["sign_up"]}</a>' if accounts else ""
    return _page(lang, text["required"], f"""<p>{text["required_text"]}</p>
<div class="actions"><a class="button" href="{f"{auth.LOGIN}?lang={lang}" if accounts else "/"}">{text["sign_in"]}</a>
{sign_up}</div>""", 401, switch=accounts)


def _confirm(lang: str, pending: dict, notice: str | None) -> HTMLResponse:
    text = TEXTS[lang]
    if not notice and pending.get("tried"):
        notice = "still"
    # Auth0 peut garder un moment l'ancien état de l'adresse : au deuxième essai, la personne s'identifie à nouveau.
    again = "&amp;fresh=1" if pending.get("tried") else ""
    resend = f"""<form method="post" action="{CONFIRM}?lang={lang}"><button class="link">{text["resend"]}</button></form>
""" if account.management else ""
    return _page(lang, text["confirm"], f"""{f'<p class="notice" role="status">{text[notice]}</p>' if notice else ""}
<p>{text["confirm_text"].format(email=f"<strong>{escape(pending['email'])}</strong>")}</p>
<p>{text["confirm_help"]}</p>
<div class="actions"><a class="button" href="{auth.LOGIN}?lang={lang}{again}">{text["confirm_done"]}</a>
{resend}<a href="{auth.LOGIN}?lang={lang}&amp;signup=1&amp;fresh=1">{text["other_address"]}</a></div>""", 200)


def may_send(key: str) -> bool:
    """Vrai, et l'envoi est compté, si `key` (une personne, par exemple) n'en a pas trop demandé."""
    now = time.time()
    with _lock:
        for old in list(_sent):
            _sent[old] = [at for at in _sent[old] if now - at < DAY_SECONDS]
            if not _sent[old]:
                del _sent[old]
        times = _sent.setdefault(key, [])
        if len(times) >= SENT_PER_DAY or (times and now - times[-1] < WAIT_SECONDS):
            return False
        times.append(now)
        return True


async def _resend(user_id: str) -> str:
    if not account.management:
        return "not_sent"
    if not may_send(user_id):
        return "wait"
    try:
        await run_in_threadpool(account.management.send_confirmation, user_id)
    except account.Failed as exc:
        log.error("Lien de confirmation non envoyé : %s", exc)
        return "not_sent"
    return "sent"


async def respond(request: Request) -> Response:
    """Réponse à l'une des adresses PATHS."""
    session, path, lang = request.session, request.url.path, language(request)
    if request.query_params.get("lang") == lang:
        session["lang"] = lang
    text = TEXTS[lang]
    if path == CONFIRM:
        pending = session.get("pending")
        if session.get("user") or not pending:
            return RedirectResponse("/", 303)
        if request.method == "POST":
            # Le cookie SameSite=Lax n'accompagne pas un formulaire envoyé depuis un autre site.
            session["notice"] = await _resend(pending["id"])
            return RedirectResponse(CONFIRM, 303)
        return _confirm(lang, pending, session.pop("notice", None))
    if path == CHANGED:
        return _page(lang, text["changed"], f"""<p>{text["changed_text"]}</p>
<p>{text["changed_help"]}</p>
<div class="actions"><a class="button" href="{auth.LOGIN}?lang={lang}&amp;fresh=1">{text["sign_in"]}</a></div>""", 200)
    if path == OTHER:
        return _page(lang, text["other"], f"""<p>{text["other_text"]}</p>
<div class="actions"><a class="button" href="/#profile">{text["profile"]}</a></div>""", 403)
    return _page(lang, text["failed"], f"""<p>{text["failed_text"]}</p>
<div class="actions"><a class="button" href="{auth.LOGIN}?lang={lang}">{text["retry"]}</a></div>""", 403)
