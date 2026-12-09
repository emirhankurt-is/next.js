import styles from './card.module.css'

export function Card({ title }: { title: string }) {
  return (
    <div className={`${styles.check} ${styles.marker}`} data-check="card">
      {title}
    </div>
  )
}
