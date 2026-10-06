import neo4j from 'neo4j-driver'

import { recursivelyTypeGraphItems } from './boltMappings'
import { addTypesAsField } from './setup-bolt-worker'

test('batch codec preserves nested graph/temporal types, marker properties and large integers', () => {
  const {
    Node,
    Relationship,
    Path,
    PathSegment,
    Point,
    Date,
    DateTime,
    Duration,
    LocalDateTime,
    LocalTime,
    Time,
    Record
  } = neo4j.types
  const node = new Node(
    neo4j.int(1),
    ['N'],
    { 'transport-class': 'literal', amount: neo4j.int('9007199254740993') },
    'n1'
  )
  const end = new Node(neo4j.int(2), ['N'], {}, 'n2')
  const rel = new Relationship(
    neo4j.int(3),
    neo4j.int(1),
    neo4j.int(2),
    'R',
    {},
    'r3',
    'n1',
    'n2'
  )
  const values = [
    node,
    rel,
    new Path(node, end, [new PathSegment(node, rel, end)]),
    new Point(4326, 1, 2),
    new Date(2026, 10, 6),
    new DateTime(2026, 10, 6, 1, 2, 3, 4, 0),
    new Duration(1, 2, 3, 4),
    new LocalDateTime(2026, 10, 6, 1, 2, 3, 4),
    new LocalTime(1, 2, 3, 4),
    new Time(1, 2, 3, 4, 0),
    neo4j.int('9007199254740993'),
    { 'transport-class': 'Node', nested: [neo4j.int(4)] },
    null
  ]
  const source = {
    records: [new Record(['value'], [values])],
    summary: {
      notifications: [{ title: 'notice', description: 'description' }],
      resultAvailableAfter: neo4j.int(1),
      resultConsumedAfter: neo4j.int(2)
    }
  } as any
  // Simulate structured clone with the encoded transport's JSON-safe values.
  const result = addTypesAsField(
    JSON.parse(JSON.stringify(recursivelyTypeGraphItems(source)))
  )
  const actual = result.records[0].get('value')
  values
    .slice(0, 11)
    .forEach((value, index) =>
      expect(actual[index]).toBeInstanceOf(value!.constructor)
    )
  expect(actual[0].properties['transport-class']).toBe('literal')
  expect(actual[0].properties.amount.toString()).toBe('9007199254740993')
  expect(actual[11]['transport-class']).toBe('Node')
  expect(actual[11].nested[0].toString()).toBe('4')
  expect(result.summary.notifications).toEqual(source.summary.notifications)
  expect(result.summary.resultConsumedAfter.toString()).toBe('2')
})

test('Neo4j 6 Vector transport preserves storage type and INT64 precision', () => {
  for (const array of [
    new Int8Array([1]),
    new Int16Array([2]),
    new Int32Array([3]),
    new BigInt64Array([9007199254740993n]),
    new Float32Array([1.5]),
    new Float64Array([2.5, Infinity, NaN])
  ]) {
    const vector = new neo4j.types.Vector(array)
    const encoded = recursivelyTypeGraphItems({
      records: [new neo4j.types.Record(['vector'], [vector])],
      summary: {}
    })
    const decoded = addTypesAsField(encoded).records[0].get('vector')
    expect(decoded).toBeInstanceOf(neo4j.types.Vector)
    expect(decoded.getType()).toBe(vector.getType())
    expect(Array.from(decoded.asTypedArray())).toEqual(
      Array.from(array as Iterable<number | bigint>)
    )
  }
})
