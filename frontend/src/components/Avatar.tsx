import { useState } from 'react'

/** Photo choisie ici ou chez Google, dans un cercle ; une silhouette quand il n'y en a pas ou qu'elle ne se charge pas. */
export function Avatar({ picture }: { picture: string | null }) {
  const [failed, setFailed] = useState<string | null>(null) // la photo peut changer
  return (
    <span className="avatar">
      {picture && failed !== picture ? (
        <img src={picture} alt="" referrerPolicy="no-referrer" onError={() => setFailed(picture)} />
      ) : (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="7.5" r="4.5" />
          <path d="M3 22c0-5 4-8 9-8s9 3 9 8z" />
        </svg>
      )}
    </span>
  )
}
