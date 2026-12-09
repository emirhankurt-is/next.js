import Link from 'next/link'
import './globals.css'

export const metadata = { title: 'inline-css bench' }

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body>
        <nav className="flex gap-4 p-2">
          <Link href="/" id="nav-home">
            Home
          </Link>
          <Link href="/products" id="nav-products">
            Products
          </Link>
          <Link href="/products/1" id="nav-product">
            Product 1
          </Link>
          <Link href="/blog" id="nav-blog">
            Blog
          </Link>
          <Link href="/about" id="nav-about">
            About
          </Link>
          <Link href="/dynamic-classes" id="nav-dynamic">
            Dynamic classes
          </Link>
        </nav>
        <div className="globals-check globals-marker" data-check="globals">
          root layout
        </div>
        <p id="prehydration" className="prehydration-probe">
          pre-hydration probe
        </p>
        <script
          dangerouslySetInnerHTML={{
            // Like a theme/cookie banner script: changes classes before
            // hydration, so they are not part of the server HTML.
            __html: `document.documentElement.classList.add('prehydration-flag');document.getElementById('prehydration').setAttribute('data-expect-outline','rgb(203, 3, 4)')`,
          }}
        />
        {children}
      </body>
    </html>
  )
}
