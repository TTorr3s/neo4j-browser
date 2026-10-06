import { Record as Neo4jRecord } from 'neo4j-driver'

import {
  recordToJSONMapper,
  recordToStringArray,
  stringifyResultArray
} from './helpers'
import { csvFormat, stringModifier } from 'services/bolt/cypherTypesFormatting'
import { serializeCSVRow } from 'services/serializer'
import { stringifyMod } from 'services/utils'

export type ResultExportFormat = 'csv' | 'json'

export async function* encodeResult(
  records: Neo4jRecord[],
  format: ResultExportFormat
): AsyncGenerator<string> {
  if (format === 'csv') {
    const keys = records[0]?.length > 0 ? records[0].keys : []
    yield serializeCSVRow(stringifyResultArray(csvFormat, [keys])[0])
  } else yield '['
  for (let start = 0; start < records.length; start += 256) {
    let chunk = ''
    for (
      let index = start;
      index < Math.min(start + 256, records.length);
      index++
    ) {
      chunk +=
        format === 'csv'
          ? '\n' +
            serializeCSVRow(
              stringifyResultArray(csvFormat, [
                recordToStringArray(records[index], true)
              ])[0]
            )
          : (index ? ',' : '') +
            '\n' +
            stringifyMod(recordToJSONMapper(records[index]), stringModifier, 2)
    }
    yield chunk
    // Yield a task, allowing input and paint between export chunks.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  }
  if (format === 'json') yield records.length ? '\n]' : ']'
}

export async function resultExportParts(
  records: Neo4jRecord[],
  format: ResultExportFormat
): Promise<string[]> {
  const parts: string[] = []
  for await (const part of encodeResult(records, format)) parts.push(part)
  return parts
}
