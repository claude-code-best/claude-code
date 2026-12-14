import type React from 'react';
import { Box, Text, stringWidth } from '@anthropic/ink';
import type { NormalizedMessage } from '../types/message.js';

type Props = {
  message: NormalizedMessage;
  isTranscriptMode: boolean;
};

export function MessageModel({ message, isTranscriptMode }: Props): React.ReactNode {
  if (!isTranscriptMode || message.type !== 'assistant') return null;
  const model = message.message?.model;
  const content = message.message?.content;
  if (typeof model !== 'string' || !model || !Array.isArray(content) || !content.some(item => item?.type === 'text')) {
    return null;
  }

  return (
    <Box minWidth={stringWidth(model) + 8}>
      <Text dimColor>{model}</Text>
    </Box>
  );
}
