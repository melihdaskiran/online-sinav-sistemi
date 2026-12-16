import assert from 'node:assert/strict';

const frameSeparator = '\x1e';
const path = '/api/live-exams';

function hubTransport(baseUrl, cookie) {
  return async (method, url, body) => {
    const response = await fetch(new URL(url, baseUrl), {
      method,
      headers: {
        Cookie: cookie,
        'X-Exam-Request': '1',
        ...(body !== undefined && { 'Content-Type': 'text/plain; charset=UTF-8' }),
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    });
    const text = await response.text();
    if (method !== 'DELETE') assert.equal(response.status, 200, `${method} SignalR Long Polling`);
    return text;
  };
}

async function connect(baseUrl, cookie) {
  const send = hubTransport(baseUrl, cookie);
  const negotiation = JSON.parse(await send('POST', `${path}/negotiate?negotiateVersion=1`));
  assert.ok(negotiation.availableTransports?.some(({ transport }) => transport === 'LongPolling'));
  assert.ok(typeof negotiation.connectionToken === 'string' && negotiation.connectionToken.length > 0);
  const connection = `${path}?${new URLSearchParams({ id: negotiation.connectionToken })}`;
  const receive = async () => (await send('GET', connection)).split(frameSeparator).filter(Boolean)
    .map((frame) => JSON.parse(frame));
  const transmit = (frame) => send('POST', connection, JSON.stringify(frame) + frameSeparator);
  const close = () => send('DELETE', connection);

  try {
    await send('GET', connection);
    await transmit({ protocol: 'json', version: 1 });
    assert.ok((await receive()).some((frame) => Object.keys(frame).length === 0), 'SignalR el sıkışması tamamlanmalı.');
    return { receive, transmit, close };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}

async function watchExam(client, examId) {
  await client.transmit({ type: 1, invocationId: 'watch', target: 'WatchExam', arguments: [examId] });
  const frames = await client.receive();
  const completion = frames.find((frame) => frame.type === 3 && frame.invocationId === 'watch');
  assert.ok(completion, 'Sınav aboneliği için SignalR yanıtı bekleniyor.');
  return completion;
}

export async function probeLiveExam({ baseUrl, examId, instructorCookie, otherInstructorCookie, changes }) {
  const instructor = await connect(baseUrl, instructorCookie);
  try {
    const owner = await watchExam(instructor, examId);
    assert.ok(owner.error === undefined, 'Sınav sahibi canlı bildirimlere abone olabilmeli.');

    const otherInstructor = await connect(baseUrl, otherInstructorCookie);
    try {
      const denied = await watchExam(otherInstructor, examId);
      assert.ok(typeof denied.error === 'string' && denied.error.length > 0, 'Başka bir eğitmenin aboneliği reddedilmeli.');
    } finally {
      await otherInstructor.close().catch(() => {});
    }

    for (const change of changes) {
      await change();
      const frames = await instructor.receive();
      const notification = frames.find((frame) => frame.type === 1 && frame.target === 'ExamChanged');
      assert.ok(notification, 'Sınavdaki değişiklik eğitmene bildirilmeli.');
      assert.ok(Array.isArray(notification.arguments) && notification.arguments.length === 0,
        'Canlı bildirim sınav veya öğrenci verisi taşımamalı.');
    }
  } finally {
    await instructor.close().catch(() => {});
  }
}
