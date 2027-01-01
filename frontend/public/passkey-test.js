// Essai jetable pour #72 : une clé d'accès (passkey) peut-elle aussi chiffrer ? Ne pas fusionner.
//
// Comme le ferait le vrai site : la clé d'accès donne un secret (extension PRF de WebAuthn), ce secret verrouille une clé
// tirée au hasard, et c'est cette dernière qui chiffre. Seuls des textes chiffrés et des résultats sont gardés dans le navigateur.
'use strict'

const SAVED = 'openterm-passkey-test'
const SENTENCE = 'Made-up example: 12 shares of Example SA'
const NAMES = { asked: 'Test 1 (made for encryption)', plain: 'Test 2 (ordinary passkey)', other: 'Test 3 (code)' }
const SALT = new TextEncoder().encode('tradingdata.fr passkey test 1') // public : le secret vient de la clé d'accès

const random = (length) => crypto.getRandomValues(new Uint8Array(length))
const toText = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

function load() {
  try {
    return JSON.parse(localStorage.getItem(SAVED)) ?? {}
  } catch {
    return {}
  }
}
const state = load()

function save(test, changes) {
  state[test] = { ...state[test], ...changes }
  localStorage.setItem(SAVED, JSON.stringify(state))
}

/** Erreur à montrer telle quelle : la réponse est « non », et non une panne. */
class No extends Error {}

/** Demande la clé d'accès, et donne son secret. Sans `id`, la personne choisit laquelle. */
async function secret(id) {
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: random(32), // personne ne vérifie la signature : il ne s'agit pas de se connecter
      userVerification: 'required',
      allowCredentials: id ? [{ type: 'public-key', id: toBytes(id) }] : [],
      extensions: { prf: { eval: { first: SALT } } },
    },
  })
  const first = credential.getClientExtensionResults().prf?.results?.first
  if (!first) throw new No('this passkey gives no secret: it can sign in, but not encrypt')
  return crypto.subtle.importKey('raw', first, 'HKDF', false, ['deriveKey', 'deriveBits'])
}

const hkdf = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: new TextEncoder().encode(info) })
const lockOf = (from) => crypto.subtle.deriveKey(hkdf('lock'), from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

async function seal(key, bytes) {
  const iv = random(12)
  return { iv: toText(iv), data: toText(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)) }
}
const unseal = (key, { iv, data }) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: toBytes(iv) }, key, toBytes(data))
const dataKey = (bytes) => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])

const actions = {
  async create(test) {
    const name = `tradingdata.fr test ${test === 'asked' ? 1 : 2}`
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'tradingdata.fr test' },
        user: { id: random(16), name, displayName: name },
        challenge: random(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        extensions: test === 'asked' ? { prf: {} } : {},
      },
    })
    const enabled = credential.getClientExtensionResults().prf?.enabled
    save(test, {
      id: toText(credential.rawId), sealed: null, encrypt: null, decrypt: null,
      create: `yes${test === 'asked' ? `, encryption announced: ${enabled ?? 'not said'}` : ''}`,
    })
    return 'Passkey created. Now press "2. Encrypt".'
  },

  async encrypt(test) {
    const lock = await lockOf(await secret(state[test].id))
    const key = random(32)
    save(test, {
      sealed: { key: await seal(lock, key), text: await seal(await dataKey(key), new TextEncoder().encode(SENTENCE)) },
      encrypt: 'yes', decrypt: null,
    })
    return 'Encrypted. Now press "3. Reload and decrypt": the page reloads, then press the button again.'
  },

  async decrypt(test) {
    const { id, sealed } = state[test]
    const key = await unseal(await lockOf(await secret(id)), sealed.key)
    const text = new TextDecoder().decode(await unseal(await dataKey(key), sealed.text))
    if (text !== SENTENCE) throw new No('the decrypted text is different')
    save(test, { decrypt: 'yes, after reloading the page' })
    return `It works. Decrypted: "${text}"`
  },

  async code() {
    const bits = await crypto.subtle.deriveBits(hkdf('code'), await secret(), 40) // ne révèle rien du verrou
    const code = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('')
    save('other', { code })
    return `Code: ${code}`
  },
}

const device = { passkeys: 'PublicKeyCredential' in window ? 'yes' : 'no', announced: 'not said' }

function show() {
  for (const test of ['asked', 'plain']) {
    const done = state[test] ?? {}
    const button = (name) => document.querySelector(`#${test} [data-do=${name}]`)
    button('encrypt').disabled = !done.id
    button('decrypt').disabled = !done.sealed
    button('decrypt').textContent = reloaded === test ? '3. Decrypt' : '3. Reload and decrypt'
  }
  const line = (test) => {
    const { create, encrypt, decrypt } = state[test] ?? {}
    return `${NAMES[test]}\n  created: ${create ?? '-'}\n  encrypted: ${encrypt ?? '-'}\n  decrypted: ${decrypt ?? '-'}`
  }
  document.getElementById('report').textContent = [
    `Browser: ${navigator.userAgent}`,
    `Passkeys available: ${device.passkeys}`,
    `Encryption announced by the browser: ${device.announced}`,
    line('asked'), line('plain'), `${NAMES.other}: ${state.other?.code ?? '-'}`,
  ].join('\n')
}

function say(test, text, kind = '') {
  const status = document.querySelector(`#${test} .status`)
  status.textContent = text
  status.className = `status ${kind}`
}

// Après « Reload and decrypt », il faut un nouvel appui : Safari refuse une clé d'accès demandée sans geste.
const RELOADED = `${SAVED}-reloaded`
let reloaded = sessionStorage.getItem(RELOADED)
sessionStorage.removeItem(RELOADED)

let busy = false
async function run(test, action) {
  if (busy) return
  if (action === 'decrypt' && reloaded !== test) {
    sessionStorage.setItem(RELOADED, test)
    location.reload()
    return
  }
  busy = true
  say(test, 'Waiting for your passkey…')
  try {
    say(test, await actions[action](test), 'ok')
  } catch (error) {
    const reason = error instanceof No ? error.message
      : error.name === 'NotAllowedError' ? 'cancelled, refused or timed out (NotAllowedError)'
      : error.name === 'OperationError' ? 'the secret is not the same as before (OperationError)'
      : `${error.name}: ${error.message}`
    save(test, { [action]: `NO, ${reason}` })
    say(test, `Did not work: ${reason}.`, 'bad')
  } finally {
    busy = false
    show()
  }
}

for (const button of document.querySelectorAll('[data-do]')) {
  button.addEventListener('click', () => run(button.closest('section').id, button.dataset.do))
}
document.getElementById('clear').addEventListener('click', () => {
  localStorage.removeItem(SAVED)
  location.reload()
})
document.getElementById('copy').addEventListener('click', async () => {
  const note = document.getElementById('note')
  try {
    await navigator.clipboard.writeText(document.getElementById('report').textContent)
    note.textContent = 'Copied.'
  } catch {
    getSelection().selectAllChildren(document.getElementById('report'))
    note.textContent = 'Could not copy: the results are selected, copy them by hand.'
  }
})

if (reloaded) say(reloaded, 'Page reloaded. Press "3. Decrypt".')
show()
if (device.passkeys === 'no') {
  for (const button of document.querySelectorAll('[data-do]')) button.disabled = true
  say('asked', 'This browser does not support passkeys.', 'bad')
} else {
  window.PublicKeyCredential.getClientCapabilities?.().then((capabilities) => {
    device.announced = { true: 'yes', false: 'no' }[capabilities['extension:prf']] ?? 'not said'
    show()
  }, () => {})
}
