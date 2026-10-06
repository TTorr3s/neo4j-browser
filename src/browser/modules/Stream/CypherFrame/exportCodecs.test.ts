import neo4j from 'neo4j-driver'

import { resultExportParts } from './exportCodecs'
import {
  recordToJSONMapper,
  recordToStringArray,
  stringifyResultArray
} from './helpers'
import { csvFormat, stringModifier } from 'services/bolt/cypherTypesFormatting'
import { CSVSerializer } from 'services/serializer'
import { stringifyMod } from 'services/utils'

test.each([0, 1, 513])(
  'export codecs preserve existing CSV and JSON bytes (%i records)',
  async count => {
    const records = Array.from(
      { length: count },
      (_, i) =>
        new neo4j.types.Record(
          ['a', 'b'],
          [
            neo4j.int('9007199254740993'),
            { text: 'a,"b\n', values: [null, neo4j.int(i)] }
          ]
        )
    )
    const keys = records[0]?.keys || []
    const formatted = stringifyResultArray(csvFormat, [
      keys,
      ...records.map(record => recordToStringArray(record, true))
    ])
    const csv = CSVSerializer(formatted.shift())
    csv.appendRows(formatted)
    expect((await resultExportParts(records, 'csv')).join('')).toBe(
      csv.output()
    )
    expect((await resultExportParts(records, 'json')).join('')).toBe(
      stringifyMod(records.map(recordToJSONMapper), stringModifier, true)
    )
  }
)
