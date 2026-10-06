import { saveChunks } from './saveChunks'

async function* chunks() {
  yield 'first'
  yield 'second'
}
afterEach(() => {
  delete window.showSaveFilePicker
})

test('native saving writes chunks in order and closes once', async () => {
  const writable = {
    write: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined)
  }
  window.showSaveFilePicker = jest
    .fn()
    .mockResolvedValue({ createWritable: async () => writable })
  expect(await saveChunks(chunks(), 'rows.csv', 'text/csv')).toEqual({
    status: 'saved',
    method: 'file-system-access'
  })
  expect(writable.write.mock.calls).toEqual([['first'], ['second']])
  expect(writable.close).toHaveBeenCalledTimes(1)
})

test('real write errors remain visible and abort the partial file; cancellation is separate', async () => {
  const error = new Error('disk full')
  const writable = {
    write: jest.fn().mockRejectedValue(error),
    close: jest.fn(),
    abort: jest.fn().mockResolvedValue(undefined)
  }
  window.showSaveFilePicker = jest
    .fn()
    .mockResolvedValue({ createWritable: async () => writable })
  expect(await saveChunks(chunks(), 'rows.csv', 'text/csv')).toEqual({
    status: 'error',
    error
  })
  expect(writable.abort).toHaveBeenCalledTimes(1)
  expect(writable.close).not.toHaveBeenCalled()
  window.showSaveFilePicker = jest
    .fn()
    .mockRejectedValue(new DOMException('cancel', 'AbortError'))
  expect(await saveChunks(chunks(), 'rows.csv', 'text/csv')).toEqual({
    status: 'cancelled'
  })
})
