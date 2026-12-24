import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModel } from 'ai';
import models from '../../models.json' with { type: 'json' };

export const defaultModel = models.bidders.middle;

export function openModel(id: string, apiKey: string): { model: LanguageModel; cacheMarkers: boolean } {
  const openrouter = createOpenRouter({ apiKey });
  return {
    // Reasoning has to be set here. The provider ignores the SDK's own `reasoning` option.
    model: openrouter(id, { reasoning: { effort: 'low' }, usage: { include: true } }),
    cacheMarkers: id.startsWith('anthropic/'),
  };
}
