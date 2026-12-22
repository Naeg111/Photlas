/**
 * Spec#162: 仕事を、決めた数まで同時に動かす。
 *
 * 1つ終わるごとに、並び順で次の仕事を始める。shouldStop が true になったら新しい仕事を始めず、
 * 動いている仕事が終わるのを待って返る。仕事の失敗は run の中で扱う。run が投げたときも、
 * 動いている仕事が終わるのを待ってから、最初のエラーを投げる。
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
  shouldStop: () => boolean = () => false
): Promise<void> {
  let nextIndex = 0
  const errors: unknown[] = []

  const work = async () => {
    while (nextIndex < items.length && errors.length === 0 && !shouldStop()) {
      const item = items[nextIndex]
      nextIndex += 1
      try {
        await run(item)
      } catch (error) {
        errors.push(error)
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work))
  if (errors.length > 0) throw errors[0]
}
