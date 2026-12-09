import fs from 'fs'
import path from 'path'
import { StateBadge } from '../../components/StateBadge'

export const dynamic = 'force-dynamic'

// The class name only exists in data read at request time (like a CMS), so no
// build-time analysis can see it.
function readCms(): { title: string; className: string } {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'cms.json'), 'utf8')
  )
}

export default function DynamicClasses() {
  const cms = readCms()
  return (
    <main>
      <h1>Runtime-only class names</h1>
      <p
        id="cms"
        className={cms.className}
        data-expect-outline="rgb(201, 1, 2)"
      >
        {cms.title}
      </p>
      <StateBadge />
    </main>
  )
}
