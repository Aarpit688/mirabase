// Local retrieval experiment. Seed once, then run each engine build against the same immutable file versions.
// Only synthetic evidence is written. The manifest has version IDs and Space IDs, no keys.
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Mirabase } from '../../sdk/dist/index.js';

const cases = [
  {
    id: 'field-trip', copies: 7,
    task: 'Where is the spring field trip meeting point? Which bus route should we take? Who brings the first aid kit?',
    files: [
      ['Willow Pier', 'The spring field trip meeting point is Willow Pier. Please arrive early with lunch and a water bottle.'],
      ['B47', 'Take bus route B47 to the waterfront.'],
      ['Marisol', 'Marisol brings the first aid kit.'],
    ],
  },
  {
    id: 'publishing', copies: 16,
    task: 'Confirm the paperback production schedule deadline. Find the cover illustrator. Which printer handles proofs?',
    files: [
      ['23 April', 'The paperback production schedule deadline is 23 April. Editors should send typeset pages to the coordinating desk.'],
      ['Tenzin', 'Tenzin is the cover illustrator.'],
      ['Pinwheel', 'Pinwheel is the printer for all proofs.'],
    ],
  },
  {
    id: 'warehouse', copies: 5,
    task: 'What is the receiving dock code and who can sign for frozen parcels? What temperature should we maintain?',
    files: [
      ['DCK92', 'Use receiving dock code DCK92. Deliveries enter through the side gate after a short inspection.'],
      ['Yasmin', 'Yasmin can sign for frozen parcels.'],
      ['minus eighteen', 'Maintain the temperature at minus eighteen degrees.'],
    ],
  },
  {
    id: 'studio', copies: 11,
    task: 'Find the recording session start time. What is the microphone model? Which backup channel is reserved?',
    files: [
      ['16:45', 'The recording session start time is 16:45. Arrive early to adjust the desk and test playback levels.'],
      ['Kestrel', 'The microphone model for the vocal track is Kestrel.'],
      ['channel seven', 'Only channel seven is reserved for backup.'],
    ],
  },
  {
    id: 'exhibit', copies: 8,
    task: '春季展览开幕日期是哪天？志愿者集合地点在哪里？谁负责展品运输？',
    files: [
      ['四月十六日', '春季展览开幕日期确定为四月十六日。各展厅提前完成布展，工作人员检查观众入口及指示牌。'],
      ['紫藤长廊', '志愿者集合地点位于紫藤长廊。'],
      ['沈安', '沈安负责展品运输。'],
    ],
  },
  {
    id: 'supplier', copies: 15,
    task: '零件采购合同付款期限是多久？质检负责人是谁？退货仓库地址是什么？',
    files: [
      ['三十五天', '零件采购合同付款期限为验收后三十五天。请核对供应商开票信息及到货单据，并保留签收记录。'],
      ['周岚', '本季度质检负责人为周岚。'],
      ['海棠路八号', '退货仓库地址为海棠路八号。'],
    ],
  },
  {
    id: 'travel', copies: 6,
    task: '这次差旅住宿报销标准和餐补金额是多少？出差审批人是谁？',
    files: [
      ['六百元', '差旅住宿报销标准为每晚六百元。办理入住时请确认发票抬头和税号，保留原始凭证。'],
      ['八十元', '餐补金额为每天八十元。'],
      ['林秋', '出差审批人是林秋。'],
    ],
  },
  {
    id: 'studio-cn', copies: 10,
    task: '本周播客录制时间是什么时候？音频剪辑由谁负责？封面使用什么尺寸？',
    files: [
      ['星期二上午', '本周播客录制时间安排在星期二上午。请各位嘉宾提前到达录音间，确认耳机和话筒工作正常。'],
      ['余夏', '音频剪辑由余夏负责。'],
      ['方形三千像素', '封面使用的尺寸是方形三千像素。'],
    ],
  },
];

const [command, manifest] = process.argv.slice(2);
if (command !== 'seed' && !(command === 'run' && manifest)) {
  throw new Error('Use seed to create eight sample Spaces or run <manifest.json> to evaluate an existing sample.');
}
const { MIRABASE_API_URL: baseUrl, MIRABASE_API_KEY: apiKey } = process.env;
if (!baseUrl || !apiKey || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname)) {
  throw new Error('Load the local starter environment first.');
}
const mb = new Mirabase({ baseUrl, apiKey });

async function seed() {
  const sample = {};
  const tag = randomUUID().slice(0, 8);
  for (const { id, copies, files } of cases) {
    const { id: space } = await mb.spaces.create({ name: `Context sample ${id} ${tag}` });
    const versions = [];
    for (const [source, [, text]] of files.entries()) {
      const group = [];
      for (let i = 0; i < (source === 0 ? copies : 1); i++) {
        const note = source === 0 ? `Batch ${i + 1}. ${text} Reference ${700 + i}.` : text;
        const file = await mb.files.write(`/notes/${source}-${i}.md`, note, { space, contentType: 'text/markdown', createOnly: true });
        group.push(file.version_id);
      }
      versions.push(group);
    }
    await mb.processing.waitAll(versions.flat(), { until: 'searchable' });
    sample[id] = { space, versions };
  }
  console.log(JSON.stringify(sample, null, 2));
}

async function run() {
  const sample = JSON.parse(await readFile(manifest, 'utf8'));
  for (const { id, task, files } of cases) {
    const { space, versions } = sample[id];
    for (const budget of [500, 1000]) {
      const started = performance.now();
      const pack = await mb.context(task, { space, tier: 'fast', render: 'compact', budget_tokens: budget });
      const ms = Math.round(performance.now() - started);
      const { text, tokens } = pack.rendered;
      const evidence = files.map(([answer], i) => {
        const item = pack.items.find((row) => row.space_id === space && versions[i].includes(row.version_id) && row.text.includes(answer));
        const found = !!item && text.includes(answer) && text.includes(`[${item.citation_id}]`);
        return { answer, found, citation: item?.citation_id, version: item?.version_id };
      });
      const withinBudget = tokens === pack.tokens_used && tokens <= budget;
      console.log(JSON.stringify({ id, task, budget, ms, tokens, withinBudget, evidence, text }));
      if (!withinBudget || pack.items.some((entry) => entry.space_id !== space)) process.exitCode = 1;
    }
  }
}

if (command === 'seed') await seed();
else await run();
