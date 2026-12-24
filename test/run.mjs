import { join } from 'node:path'
import { apply } from '../index.js'

const link = process.argv[2]
  || 'https://www.iesdouyin.com/share/video/7254006783855971619/'
const outDir = process.argv[3] || join(process.cwd(), 'test_out')

let tool
apply({
  tools: {
    register(definition) {
      tool = definition
      return () => {}
    },
  },
})

if (!tool) throw new Error('tool was not registered')
console.log('registered tool:', tool.name)

const result = await tool.execute(
  { link, output_dir: outDir },
  { signal: new AbortController().signal },
)
console.log(JSON.stringify(result, null, 2))
console.log('rendered:', tool.output.render({ link, output_dir: outDir }, result))
