import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('Internship Card: Skills row rendered horizontally without wrap, scrollable, and touch/keyboard accessible', () => {
  const cardFile = fs.readFileSync(path.resolve(__dirname, '../web/src/features/internships/InternshipCard.jsx'), 'utf-8');
  assert.ok(cardFile.includes('flex-nowrap'), 'Skills container must not wrap tags onto a second line');
  assert.ok(cardFile.includes('whitespace-nowrap'), 'Skill tags must have whitespace-nowrap');
  assert.ok(cardFile.includes('shrink-0'), 'Skill tags must have shrink-0');
  assert.ok(cardFile.includes('bg-[#E6F7F3]') && cardFile.includes('text-[#4B9C93]'), 'Skill tags must use green/teal styling');
  assert.ok(cardFile.includes('rounded-full'), 'Skill tags must be rounded-full badges');
  assert.ok(cardFile.includes('role="region"'), 'Skills row must have role="region" for accessibility');
  assert.ok(cardFile.includes('aria-label="Required skills"'), 'Skills row must have aria-label');
  assert.ok(cardFile.includes('touchAction: "pan-x"'), 'Skills row must support touch horizontal scrolling');
  assert.ok(cardFile.includes('showRightFade'), 'Gradient indicator must be present for overflow affordance');
  assert.ok(!cardFile.includes('skills.slice(0, 6)'), 'All skills should be rendered in scrollable row, not truncated to 6');
});

test('Internship Card: Description is completely omitted when absent without empty space or icon', () => {
  const cardFile = fs.readFileSync(path.resolve(__dirname, '../web/src/features/internships/InternshipCard.jsx'), 'utf-8');
  assert.ok(cardFile.includes('Boolean(description?.trim())'), 'Description section must only render when non-empty');
  assert.ok(!cardFile.includes('No description available'), 'Placeholder text must not be rendered when description is missing');
});
