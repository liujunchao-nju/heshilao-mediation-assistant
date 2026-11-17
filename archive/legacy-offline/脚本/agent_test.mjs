import { step } from '../server/agent.mjs';

const CASE1 = '楼上住户卫生间漏水，我家客厅天花板渗水发霉，墙面起皮。找过楼上两次，对方说不是他家的问题。物业来看过一次，说是楼上防水没做好，但楼上不认。我想让他修好并赔我重新刷墙的钱。';

console.log('=== 第一轮：应当追问 ===');
const t0 = Date.now();
const r1 = await step({ text: CASE1 });
console.log('状态:', r1.status, '| 耗时', Date.now() - t0, 'ms');
console.log('摘要:', r1.summary);
console.log('缺口槽位:', JSON.stringify(r1.slots));
(r1.questions || []).forEach(q => console.log('  追问', q.id, '：', q.question));
console.log('规则是否已审:', r1.rulesApproved);

console.log('\n=== 第二轮：补充回答后应当出报告 ===');
const t1 = Date.now();
const r2 = await step({
  text: CASE1,
  answers: ['维修加刷墙一共大概三千元', '是2024年5月份发现的', '有物业出的维修单，还有天花板照片']
});
console.log('状态:', r2.status, '| 耗时', Date.now() - t1, 'ms', '| 降级原因:', r2.reason || '(无)');
if (r2.raw) { console.log('原始输出前 300 字:', String(r2.raw).slice(0,300)); }
console.log('引用校验通过:', r2.citationsOk, '| 问题数:', (r2.issues || []).length);
(r2.issues || []).slice(0, 5).forEach(i => console.log('   校验问题:', i.type, i.reason));
if (r2.sections) {
  r2.sections.forEach(s => {
    const cits = (s.citations || []).length ? ' 引用' + s.citations.length : '';
    console.log(' -', s.title, '|', String(s.body).slice(0, 46).replace(/\n/g, ' '), cits);
  });
  const law = (r2.sections.find(s => s.key === 'law') || {}).citations || [];
  law.slice(0, 3).forEach(c => console.log('   法条', c.id, c.n + ' ' + c.a, '| 原文长度', (c.t || '').length));
  const cs = (r2.sections.find(s => s.key === 'cases') || {}).citations || [];
  cs.slice(0, 3).forEach(c => console.log('   案例', c.caseId));
}
console.log('\n免责声明:', r2.disclaimer);
