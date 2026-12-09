import styles from './shop.module.css'

export default function ShopLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <section>
      <div className={`${styles.check} ${styles.marker}`} data-check="shop">
        shop layout (nested)
      </div>
      {children}
    </section>
  )
}
