import { ResultSummary } from 'neo4j-driver'

export function shouldRefreshMetadata(summary?: ResultSummary): boolean {
  if (!summary || summary.queryType !== 'r') return true
  const counters = summary.counters as unknown as
    | {
        containsUpdates?: () => boolean
        containsSystemUpdates?: () => boolean
        _stats?: Record<string, number>
        _systemUpdates?: number
      }
    | undefined
  if (!counters || (!counters.containsUpdates && !('_stats' in counters)))
    return true
  return !!(
    counters.containsUpdates?.() ||
    counters.containsSystemUpdates?.() ||
    counters._systemUpdates ||
    Object.values(counters._stats ?? {}).some(value => value > 0)
  )
}
