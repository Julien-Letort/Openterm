// Auth0 Action: tells the site that a password has changed, so that it ends the sessions already open.
// Trigger: Post Change Password. How to install it: see "Account management" in the README.
//
// Secrets of the Action (its key icon), never written here:
//   SITE           address of the site, such as https://tradingdata.fr
//   CLIENT_SECRET  Client Secret of the web application people sign in to, in the same tenant
const { createHmac } = require('node:crypto')

exports.onExecutePostChangePassword = async (event) => {
  const site = (event.secrets.SITE || '').trim()
  if (!/^https:\/\/[^\s/]+\/?$/.test(site)) throw new Error(`The secret SITE must look like https://tradingdata.fr, not "${site}"`)
  if (!event.secrets.CLIENT_SECRET) throw new Error('The secret CLIENT_SECRET is missing')
  const body = JSON.stringify({ user_id: event.user.user_id, at: Date.now() / 1000 })
  const signature = createHmac('sha256', event.secrets.CLIENT_SECRET.trim()).update(`password-changed.${body}`).digest('hex')
  // An Action has 20 seconds in all, and the site may need a few to start.
  let problem
  for (const wait of [12000, 5000]) {
    try {
      const response = await fetch(new URL('/auth/password-changed', site), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(wait),
      })
      if (response.status === 204) return
      problem = `HTTP ${response.status}`
    } catch (error) {
      problem = [error.name, error.message, error.cause?.code || error.cause?.message].filter(Boolean).join(', ')
    }
  }
  throw new Error(`The site was not told about the password change: ${problem}`) // shown in Auth0's logs
}
