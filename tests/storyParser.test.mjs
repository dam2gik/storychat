import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStorySegments } from '../src/utils/storyParser.ts';

const speech = (speaker, text) => ({ type: 'dialogue', speaker, text });
const prose = text => ({ type: 'narration', text });

test('café scene with bold labels including colons and trailing prose', () => {
  const scene = [
    '카페 안의 음악이 잦아들었다.',
    '**민호:** "창가에 앉을까?"',
    '두 사람은 자리에 앉았다.',
    '**소연:** "응, 좋아." 소연은 가방을 내려놓았다.',
  ].join('\r\n\r\n');
  assert.deepEqual(parseStorySegments(scene), [
    prose('카페 안의 음악이 잦아들었다.'), speech('민호', '창가에 앉을까?'),
    prose('두 사람은 자리에 앉았다.'), speech('소연', '응, 좋아.'),
    prose('소연은 가방을 내려놓았다.'),
  ]);
});

test('speaker changes and narration within one line', () => {
  assert.deepEqual(parseStorySegments('비가 내렸다. **유나**: “왜?” 우산을 폈다. 진：「비가 와.」'), [
    prose('비가 내렸다.'), speech('유나', '왜?'), prose('우산을 폈다.'), speech('진', '비가 와.'),
  ]);
});

test('preserves earlier formats and quoted words in prose', () => {
  assert.deepEqual(parseStorySegments('[유나] 『잠깐!』\n진\n"무슨 일이야?"\n“아무것도.”'), [
    speech('유나','잠깐!'), speech('진','무슨 일이야?'), speech('', '아무것도.'),
  ]);
  assert.deepEqual(parseStorySegments('그는 "라떼', true), [prose('그는 "라떼')]);
  const text = '그는 "라떼"라는 글자를 보았다.\n\n시간: 12:30';
  assert.deepEqual(parseStorySegments(text), [prose(text)]);
});

test('streaming keeps the same speaker before and after a closing quote', () => {
  const text = '**소연:** "반가워요';
  assert.deepEqual(parseStorySegments(text, true), [speech('소연', '반가워요')]);
  assert.deepEqual(parseStorySegments(text + '" 웃었다.'), [speech('소연', '반가워요'), prose('웃었다.')]);
});

test('bold label alone, bare label on previous line and very long dialogue', () => {
  const long = '한참 동안 이어진 이야기. '.repeat(200).trim();
  assert.deepEqual(parseStorySegments('**소연:** 안녕하세요!\n**민호:**\n"' + long + '"'), [
    speech('소연','안녕하세요!'), speech('민호',long),
  ]);
});
