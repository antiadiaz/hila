import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareBoard, createPrompt, validateSuggestions, isDesktop, MAX_CARDS} from '../hila-ai.mjs';

const board = {
  id: 'secret-board', name: 'private-name', references: {text: 'secret-ref'},
  cards: [
    {id: 'private-id-1', title: 'Color', text: 'Paleta', stickies: [{text: 'secret-note'}]},
    {id: 'private-id-2', title: 'Contraste', text: 'Accesibilidad'},
    {id: 'private-id-3', title: 'Tipografía', text: 'Lectura'},
    {id: 'empty', title: '', text: ''},
  ],
  edges: [{a: 'private-id-1', b: 'private-id-2'}],
};
const snapshot = () => prepareBoard(board, c => c.text);

test('minimal and bounded inputs; no IDs, notes, references or board name', () => {
  const snap = snapshot();
  assert.equal(snap.cards.length, 3);
  assert.deepEqual(snap.edges, [[1,2]]);
  const prompt = createPrompt(snap);
  for (const secret of ['secret-board','private-name','secret-ref','secret-note','private-id-1']) assert.ok(!prompt.includes(secret));
  assert.ok(prompt.includes('Accesibilidad'));
  const many = prepareBoard({cards: Array.from({length: 50}, (_,i)=>({id:String(i),title:'x'.repeat(150),text:'x'.repeat(1000)}))}, c=>c.text);
  assert.equal(many.total,50);
  assert.equal(many.cards.length,MAX_CARDS);
  assert.equal(many.cards[0].title.length,100);
  assert.equal(many.cards[0].body.length,320);
});

test('rejects invalid IDs, self edges, existing edges and duplicate suggestions', () => {
  const got = validateSuggestions(JSON.stringify({connections: [
    {a:1,b:2,reason:'already linked'}, {a:1,b:1,reason:'self'},
    {a:1,b:99,reason:'invented'}, {a:1,b:3,reason:'related'},
    {a:3,b:1,reason:'duplicate'}, {a:'2',b:3,reason:'wrong type'},
    {a:2,b:3,reason:42}
  ],groups:[
    {name:'Lectura',cards:[2,3,99,3]}, {name:'duplicate',cards:[3,2]},
    {name:'invalid',cards:[99,1]}, {name:42,cards:[1,2]},
  ]}), snapshot(), board.edges);
  assert.equal(got.connections.length,1);
  assert.equal(got.connections[0].b.id,'private-id-3');
  assert.equal(got.groups.length,1);
  assert.deepEqual(got.groups[0].cards.map(c=>c.id),['private-id-2','private-id-3']);
});

test('malformed output rejects instead of mutating the board', () => {
  for (const output of ['not json','{}','null', '{"connections":[],"groups":null}']) {
    assert.throws(()=>validateSuggestions(output,snapshot(),board.edges));
  }
  assert.equal(board.edges.length,1);
});

test('desktop feature detection rules reject mobile and iPad disguise', () => {
  assert.equal(isDesktop({userAgent:'Mozilla Windows Chrome',platform:'Win32'}),true);
  assert.equal(isDesktop({userAgent:'Android Chrome'}),false);
  assert.equal(isDesktop({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}),false);
  assert.equal(isDesktop({userAgentData:{mobile:true}}),false);
});
