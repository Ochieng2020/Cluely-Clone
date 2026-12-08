import { ASSIST_VERSION, AssistEventSchema, AssistRequestSchema, createAssistStreamValidator } from '@rehearsal/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getFixture, sampleQuestions, streamMockAnswer } from '@rehearsal/assist-mock'

const codingRequest = AssistRequestSchema.parse({
  version: ASSIST_VERSION,
  requestId: '550e8400-e29b-41d4-a716-446655440000',
  question: sampleQuestions.coding,
  language: 'TypeScript',
  mode: 'explanation',
  history: [],
})

afterEach(() => vi.useRealTimers())

describe('mock stream', () => {
  it('cancels the initial delay immediately and clears its timer', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const iterator = streamMockAnswer(codingRequest, { speed: 'Normal', signal: controller.signal })
    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'start' } })
    const firstChunk = expect(iterator.next()).rejects.toMatchObject({ name: 'AbortError' })

    controller.abort()

    await firstChunk
    expect(vi.getTimerCount()).toBe(0)
    await expect(iterator.next()).resolves.toMatchObject({ done: true })
  })

  it('streams a partial chunk, then cancels a pending later chunk', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const iterator = streamMockAnswer(codingRequest, { speed: 'Normal', signal: controller.signal })
    await iterator.next()
    const firstChunk = iterator.next()
    await vi.advanceTimersByTimeAsync(1000)
    const first = await firstChunk
    expect(first.done).toBe(false)
    expect(first.value).toMatchObject({ type: 'delta', text: expect.stringMatching(/^### Two Sum/) })
    expect(first.value).not.toMatchObject({ text: expect.stringContaining('Complexity') })

    const secondChunk = expect(iterator.next()).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()

    await secondChunk
    expect(vi.getTimerCount()).toBe(0)
    await expect(iterator.next()).resolves.toMatchObject({ done: true })
  })

  it.each([
    { question: sampleQuestions.coding, image: undefined, expected: '### Two Sum' },
    { question: '', image: { mediaType: 'image/png', data: 'iVBORw0KGgo=' }, expected: 'Image attached.' },
  ])('runs a validated $expected request through the shared lifecycle', async ({ question, image, expected }) => {
    vi.useFakeTimers()
    const request = AssistRequestSchema.parse({ ...codingRequest, question, image })
    const validator = createAssistStreamValidator(request.requestId)
    const output = (async () => {
      let answer = ''
      const stream = streamMockAnswer(request, { speed: 'Fast', signal: new AbortController().signal })
      for await (const object of stream) {
        const event = AssistEventSchema.parse(object)
        validator.accept(event)
        if (event.type === 'delta') answer += event.text
      }
      expect(validator.finish()).toMatchObject({ type: 'done', finishReason: 'stop' })
      return answer
    })()

    await vi.advanceTimersByTimeAsync(10_000)
    await expect(output).resolves.toContain(expected)
  })

  it('chooses the duplicate example only when the prior turn establishes Two Sum', () => {
    const question = 'What about duplicates?'
    const history = [
      { role: 'user', content: codingRequest.question },
      { role: 'assistant', content: getFixture(codingRequest) },
    ]
    const followUp = AssistRequestSchema.parse({ ...codingRequest, question, history })

    expect(followUp.history.map((message) => message.content)).not.toContain(question)
    expect(getFixture(followUp)).toContain('**[0, 1]**')
    expect(getFixture({ ...followUp, history: [] })).toContain('A starting point for practice')
  })
})
