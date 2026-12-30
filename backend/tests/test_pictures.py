"""Photo de profil. Même faux Auth0 que test_auth.py, et une fausse base ; « emulator » : voir test_preferences.py."""

import io
import struct
import uuid
import zlib

import pytest
from PIL import Image
from starlette.testclient import TestClient
from test_auth import auth0, client, sign_in  # noqa: F401  (fixtures)
from test_preferences import emulator, store  # noqa: F401

import account
import pictures
import preferences

URL = pictures.PATH
GOOGLE = "https://lh3.googleusercontent.com/a/photo=s96-c"


@pytest.fixture
def kept(monkeypatch, store):  # noqa: F811
    """Remplace les accès à Firestore."""
    class Kept(dict):
        down = False

        def check(self):
            if self.down:
                raise ConnectionError("injoignable")

        def save(self, user_id, image):
            self.check()
            self[user_id] = image
            return self.version(user_id)

        def read(self, user_id):
            self.check()
            return self.get(user_id)

        def version(self, user_id):
            self.check()
            return user_id in self and f"{zlib.crc32(self[user_id]):x}" or None

        def remove(self, user_id):
            self.check()
            self.pop(user_id, None)

    fake = Kept()
    for name in ("save", "read", "version", "remove"):
        monkeypatch.setattr(pictures, name, getattr(fake, name))
    return fake


def photo(format="JPEG", size=(400, 200), color="red", mode="RGB", **options):
    result = io.BytesIO()
    Image.new(mode, size, color).save(result, format, **options)
    return result.getvalue()


def shown(client):  # noqa: F811
    user = client.get("/api/me").json()["user"]
    return user["picture"], user["own_picture"]


def code(response):
    return response.status_code, response.json()["detail"]["code"]


def test_add_change_and_remove(client, auth0, kept):  # noqa: F811
    sign_in(client, auth0)
    assert shown(client) == (None, False) and client.get(URL).status_code == 404
    addresses = []
    for color in ("red", "blue"):
        answer = client.put(URL, content=photo(color=color)).json()
        assert answer == {"picture": answer["picture"], "own_picture": True} and shown(client) == (answer["picture"], True)
        addresses.append(answer["picture"])
        image = client.get(answer["picture"])
        assert image.headers["content-type"] == "image/webp" and image.headers["x-content-type-options"] == "nosniff"
        assert image.headers["cache-control"].startswith("private")
        with Image.open(io.BytesIO(image.content)) as seen:
            assert seen.size == (256, 256)
    assert addresses[0] != addresses[1]  # sinon le navigateur garderait l'ancienne
    assert client.delete(URL).json() == {"picture": None, "own_picture": False}
    assert shown(client) == (None, False) and client.delete(URL).status_code == 200


def test_google_account(client, auth0, kept):  # noqa: F811
    auth0.claims = {"sub": "google-oauth2|3", "picture": GOOGLE}
    sign_in(client, auth0)
    google = shown(client)[0]
    assert google and google.startswith("https://lh3.")
    client.put(URL, content=photo())
    client.get("/auth/logout")
    sign_in(client, auth0)  # Google redonne sa photo : celle choisie ici reste
    assert shown(client)[0].startswith(URL) and shown(client)[1] is True
    assert client.delete(URL).json() == {"picture": google, "own_picture": False}


def test_only_the_owner_sees_it(client, auth0, kept):  # noqa: F811
    sign_in(client, auth0)
    address = client.put(URL, content=photo()).json()["picture"]
    other = TestClient(client.app, base_url="https://tradingdata.fr", follow_redirects=False)
    for method in ("GET", "PUT", "DELETE"):
        assert other.request(method, address, content=photo() if method == "PUT" else None).status_code == 401
    auth0.claims = {"sub": "auth0|2", "email": "bob@example.com"}
    sign_in(other, auth0)
    assert other.get(address).status_code == 404 and shown(other) == (None, False)
    other.delete(URL)
    assert set(kept) == {"auth0|1"}


@pytest.mark.parametrize("format", ["JPEG", "PNG", "WEBP"])
def test_formats(format):
    with Image.open(io.BytesIO(pictures.redraw(photo(format)))) as image:
        assert (image.format, image.size) == ("WEBP", (256, 256))
        assert image.getpixel((128, 128))[0] > 240


def bomb():
    """PNG de quelques octets qui annonce 50 000 × 50 000 pixels."""
    def chunk(name, content):
        return struct.pack(">I", len(content)) + name + content + struct.pack(">I", zlib.crc32(name + content))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 50000, 50000, 8, 2, 0, 0, 0)) + chunk(b"IEND", b"")


@pytest.mark.parametrize("content, expected", [
    (b"", (422, "picture_unreadable")),
    (b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", (422, "picture_unreadable")),
    (photo("GIF"), (422, "picture_unreadable")),
    (photo("BMP"), (422, "picture_unreadable")),
    (photo()[:300], (422, "picture_unreadable")),
    (photo(size=(3000, 3000)), (422, "picture_too_large")),
    (bomb(), (422, "picture_too_large")),
    (b"x" * (pictures.BYTES + 1), (413, "picture_too_large")),
], ids=["vide", "svg", "gif", "bmp", "coupée", "grande", "bombe", "lourde"])
def test_refused_files(client, auth0, kept, content, expected):  # noqa: F811
    sign_in(client, auth0)
    # Le type annoncé ne compte pas.
    assert code(client.put(URL, content=content, headers={"Content-Type": "image/jpeg"})) == expected and not kept


def test_hidden_data_is_removed():
    exif = Image.Exif()
    exif[0x010F] = "Appareil-secret"
    exif.get_ifd(0x8825)[1] = "N"  # position GPS
    original = photo(exif=exif, comment=b"commentaire-secret")
    assert b"secret" in original
    copy = pictures.redraw(original)
    assert b"secret" not in copy
    with Image.open(io.BytesIO(copy)) as image:
        assert not image.getexif() and not {"exif", "xmp", "icc_profile", "comment"} & set(image.info)


def test_direction_and_transparency():
    exif = Image.Exif()
    exif[0x0112] = 3  # prise à l'envers
    image = Image.new("RGB", (200, 200), "red")
    image.paste("blue", (0, 100, 200, 200))
    file = io.BytesIO()
    image.save(file, "JPEG", exif=exif)
    with Image.open(io.BytesIO(pictures.redraw(file.getvalue()))) as copy:
        assert copy.getpixel((128, 30))[2] > 200 and copy.getpixel((128, 220))[0] > 200
    with Image.open(io.BytesIO(pictures.redraw(photo("PNG", color=(0, 0, 0, 0), mode="RGBA")))) as copy:
        assert min(copy.getpixel((128, 128))) > 250


def test_the_database_does_not_answer(client, auth0, kept, caplog):  # noqa: F811
    auth0.claims = {"sub": "google-oauth2|3", "picture": GOOGLE}
    sign_in(client, auth0)
    kept.down = True
    picture, own = shown(client)
    assert picture.startswith("https://lh3.") and own is None  # rien à proposer
    for response in (client.put(URL, content=photo()), client.delete(URL), client.get(URL)):
        assert code(response) == (503, "picture_not_changed")
    assert "google-oauth2" not in caplog.text


def test_without_a_database(client, auth0, monkeypatch):  # noqa: F811
    monkeypatch.setattr(preferences, "store", None)
    sign_in(client, auth0)
    assert shown(client) == (None, None) and client.put(URL, content=photo()).status_code == 503
    assert client.get(URL).status_code == 404


@emulator
def test_firestore(monkeypatch):
    base, user, other = preferences.Store("essai"), f"google-oauth2|{uuid.uuid4()}", f"auth0|{uuid.uuid4()}"
    monkeypatch.setattr(preferences, "store", base)
    assert pictures.version(user) is None and pictures.read(user) is None
    image = pictures.redraw(photo())
    for person in (user, other):
        assert pictures.save(person, image) == pictures.version(person) and pictures.read(person) == image
    account.Data(base).erase(user)  # la photo part avec le compte
    assert pictures.version(user) is None and pictures.read(other) == image
    pictures.remove(other)
    pictures.remove(other)
    assert pictures.version(other) is None
