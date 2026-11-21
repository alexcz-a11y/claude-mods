// The band above the prompt (design goal 4): one line, on the terminal only; nothing before a message is judged.
import { atom, read } from 'claude-code'
import type { On } from 'claude-code'

import { bandLine } from './band.ts'
import { failOpen } from './runtime.ts'

const BAND = atom({ plugin: 'skill-pilot', key: 'band' } as const, { phase: 'idle', result: null, delivery: null })

export function registerBand(on: On): void {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isCollapsed || e.props.hasSurvey) return next(e)
    const line = await failOpen($, 'AbovePrompt', null, async () => bandLine(await read($, BAND), e.props.bodyColumns))
    if (line === null) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // What the rest of the chain draws for this row (another mod's) stays, under the line.
    const below = await next(e)
    const text =
      line.tone === 'warn' ? (
        <Text color="warning" wrap="truncate-end">
          {line.text}
        </Text>
      ) : (
        <Text dimColor={line.tone === 'dim'} wrap="truncate-end">
          {line.text}
        </Text>
      )
    return (
      <Box flexDirection="column">
        {text}
        {below}
      </Box>
    )
  })
}
