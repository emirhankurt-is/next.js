'use client'
import styles from './chart.module.css'

export default function Chart() {
  return (
    <div className={`${styles.check} ${styles.marker}`} data-check="chart">
      chart (next/dynamic)
    </div>
  )
}
