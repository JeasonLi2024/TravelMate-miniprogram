// ============================================
// Mock：stories 云函数（saveStory / getStory）
// ============================================
import { STORIES } from './_db';
import type { Story } from '@/types';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 300): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

export default function storiesHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'saveStory': {
      const story = p.story as Story;
      const idx = STORIES.findIndex((s) => s.tripId === story.tripId);
      if (idx > -1) STORIES[idx] = story;
      else STORIES.push(story);
      return delay(story, 300);
    }

    case 'getStory': {
      const story = STORIES.find((s) => s.tripId === p.tripId) || null;
      return delay(story ? { ...story } : null);
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
