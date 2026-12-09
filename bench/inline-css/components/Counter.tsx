'use client'
import { useState } from 'react'
import styles from './counter.module.css'

export function Counter() {
  const [count, setCount] = useState(0)
  return (
    <button
      id="counter"
      data-check="counter"
      className={`${styles.check} ${styles.marker} ${
        count > 0 ? styles.active : ''
      } ${styles.item0}`}
      onClick={() => setCount((c) => c + 1)}
    >
      clicked {count}
    </button>
  )
}
