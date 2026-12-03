import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createTeX } = vi.hoisted(() => ({ createTeX: vi.fn() }))
vi.mock('/vendor/tstex/index.js', () => ({ createTeX }))
vi.mock('@/services/latex/texmf-pack', () => ({
  primeTexmfCache: async () => {},
}))

const compiled = { ok: true, pdf: new Uint8Array([1]), log: '' }
const engineThatCompiles = () => ({
  compile: vi.fn().mockResolvedValue(compiled),
  dispose: vi.fn(),
})

// Each test starts without an engine.
const load = async () => {
  vi.resetModules()
  return (await import('@/services/latex/compile')).compileLatex
}

beforeEach(() => {
  createTeX.mockReset()
})

describe('compileLatex', () => {
  it('starts the engine again after it failed to start', async () => {
    const compileLatex = await load()
    createTeX
      .mockRejectedValueOnce(new Error('worker failed to load'))
      .mockResolvedValueOnce(engineThatCompiles())
    await expect(compileLatex({ 'main.tex': 'x' })).rejects.toThrow(
      'worker failed to load',
    )
    await expect(compileLatex({ 'main.tex': 'x' })).resolves.toBe(compiled)
    expect(createTeX).toHaveBeenCalledTimes(2)
  })

  it('stops waiting for an engine that does not start once aborted', async () => {
    const compileLatex = await load()
    createTeX.mockReturnValue(new Promise(() => {}))
    const controller = new AbortController()
    const compiling = compileLatex({ 'main.tex': 'x' }, controller.signal)
    controller.abort(new Error('the card closed'))
    await expect(compiling).rejects.toThrow('the card closed')
  })

  it('keeps the engine that replaced one whose compile failed late', async () => {
    const compileLatex = await load()
    let failSlow!: (error: Error) => void
    const dead = {
      compile: vi
        .fn()
        .mockImplementationOnce(
          () => new Promise((_, reject) => (failSlow = reject)),
        )
        .mockRejectedValueOnce(new Error('worker died')),
      dispose: vi.fn(),
    }
    const replacement = engineThatCompiles()
    createTeX.mockResolvedValueOnce(dead).mockResolvedValueOnce(replacement)

    const slow = compileLatex({ 'main.tex': 'slow' })
    await vi.waitFor(() => expect(dead.compile).toHaveBeenCalledTimes(1))
    await expect(compileLatex({ 'main.tex': 'x' })).rejects.toThrow(
      'worker died',
    )
    await expect(compileLatex({ 'main.tex': 'x' })).resolves.toBe(compiled)
    failSlow(new Error('timed out'))
    await expect(slow).rejects.toThrow('timed out')

    await expect(compileLatex({ 'main.tex': 'x' })).resolves.toBe(compiled)
    expect(createTeX).toHaveBeenCalledTimes(2)
    expect(replacement.dispose).not.toHaveBeenCalled()
  })
})
