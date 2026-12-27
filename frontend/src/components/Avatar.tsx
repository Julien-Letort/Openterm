import { useState } from 'react'

/** Photo du profil Google dans un cercle ; une silhouette quand il n'y en a pas ou qu'elle ne se charge pas. */
export function Avatar({ picture }: { picture: string | null }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="avatar">
      {picture && !failed ? (
        <img src={picture} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="7.5" r="4.5" />
          <path d="M3 22c0-5 4-8 9-8s9 3 9 8z" />
        </svg>
      )}
    </span>
  )
}
