import { describe, expect, it } from 'vitest';
import { TranscriptSegmentSchema } from './meeting-schema';

describe('TranscriptSegmentSchema', () => {
  it('defaults missing startSec, endSec, speakerKey, and sessionIndex safely', () => {
    const parsed = TranscriptSegmentSchema.parse({
      chunkIndex: 1,
      endSec: 5,
      speakerKey: 'Participant',
      text: 'ทดสอบไม่มี startSec',
    });
    expect(parsed.startSec).toBe(0);
    expect(parsed.endSec).toBe(5);
    expect(parsed.speakerKey).toBe('Participant');
    expect(parsed.sessionIndex).toBe(1);

    const minimal = TranscriptSegmentSchema.parse({
      text: 'minimal segment',
    });
    expect(minimal.startSec).toBe(0);
    expect(minimal.endSec).toBe(0);
    expect(minimal.speakerKey).toBe('Speaker');
    expect(minimal.sessionIndex).toBe(1);
  });
});
