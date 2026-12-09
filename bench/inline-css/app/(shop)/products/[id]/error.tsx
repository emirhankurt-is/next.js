'use client'
import styles from './error.module.css'

export default function Error({ reset }: { reset: () => void }) {
  return (
    <div className={`${styles.check} ${styles.marker}`} data-check="error">
      error <button onClick={reset}>retry</button>
    </div>
  )
}
