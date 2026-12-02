// The loopback-only chat client and the command-line parser. No network: request bodies and
// response parsing are pure; the endpoint itself is exercised in fake-engine.test.ts.
import { describe, expect, it } from 'vitest';
import { getTask, renderMessages, renderTools } from '../tasks/index.ts';
import { DEFAULT_GENERATION } from './arms.ts';
import { parseCli } from './cli.ts';
import { assertLoopback, chatBody, chatCompletion, chatUrl, parseChatResponse } from './client.ts';
import { stripReasoning, candidateOf } from './run.ts';

describe('assertLoopback', () => {
  it('accepts plain HTTP on loopback hosts', () => {
    for (const url of [
      'http://127.0.0.1:8080/v1',
      'http://localhost:1234',
      'http://[::1]:9000/v1',
    ]) {
      expect(() => assertLoopback(url)).not.toThrow();
    }
  });

  it('refuses other hosts, HTTPS and non-URLs', () => {
    for (const url of [
      'http://192.168.1.10:8080/v1',
      'http://example.com/v1',
      'https://127.0.0.1:8080/v1',
      'http://127.0.0.2:8080',
      'http://localhost.example.com',
    ]) {
      expect(() => assertLoopback(url)).toThrow(/loopback engines only/);
    }
    expect(() => assertLoopback('not a url')).toThrow(/not a URL/);
  });

  it('chatCompletion refuses a remote endpoint before any request', async () => {
    await expect(
      chatCompletion('http://example.com/v1', {
        model: 'm',
        messages: [],
        tools: [],
        generation: DEFAULT_GENERATION,
      }),
    ).rejects.toThrow(/loopback engines only/);
  });
});

describe('chatBody and chatUrl', () => {
  it('builds a non-streaming temperature-0 body; tools only for tool-call tasks', () => {
    const coding = getTask('str-01-word-wrap');
    const body = chatBody({
      model: 'm',
      messages: renderMessages(coding),
      tools: renderTools(coding),
      generation: DEFAULT_GENERATION,
    });
    expect(body).toMatchObject({ model: 'm', temperature: 0, max_tokens: 4096, stream: false });
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('seed');

    const tool = getTask('tc-01-read-file');
    const toolBody = chatBody({
      model: 'm',
      messages: renderMessages(tool),
      tools: renderTools(tool),
      generation: { ...DEFAULT_GENERATION, seed: 7 },
    });
    expect(toolBody['tools']).toEqual(renderTools(tool));
    expect(toolBody['tool_choice']).toBe('auto');
    expect(toolBody['seed']).toBe(7);
  });

  it('joins the API base and the path', () => {
    expect(chatUrl('http://127.0.0.1:8080/v1/')).toBe('http://127.0.0.1:8080/v1/chat/completions');
  });
});

describe('parseChatResponse', () => {
  it('keeps content, tool calls, finish reason and usage', () => {
    const reply = parseChatResponse({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: '1',
                type: 'function',
                function: { name: 'read_file', arguments: '{"path":"a"}' },
              },
              { function: { name: 'search', arguments: { query: 'x' } } },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 3 },
    });
    expect(reply).toEqual({
      content: '',
      toolCalls: [
        { function: { name: 'read_file', arguments: '{"path":"a"}' } },
        { function: { name: 'search', arguments: '{"query":"x"}' } },
      ],
      finishReason: 'tool_calls',
      promptTokens: 12,
      completionTokens: 3,
    });
  });

  it('tolerates a reply without usage and refuses one without choices', () => {
    expect(parseChatResponse({ choices: [{ message: { content: 'hi' } }] })).toMatchObject({
      content: 'hi',
      toolCalls: [],
      finishReason: null,
      promptTokens: null,
    });
    expect(() => parseChatResponse({ choices: [] })).toThrow(/unexpected response shape/);
    expect(() => parseChatResponse({ error: 'x' })).toThrow(/unexpected response shape/);
  });
});

describe('reply to candidate', () => {
  it('strips reasoning blocks, closed or cut off', () => {
    expect(stripReasoning('<think>```ts\nwrong\n```</think>\n```ts\nright\n```')).toBe(
      '\n```ts\nright\n```',
    );
    expect(stripReasoning('<think>never closed ```ts\nx')).toBe('');
  });

  it('takes the code block for module tasks and the tool calls for tool-call tasks', () => {
    const reply = {
      content: '<think>```ts\nexport const a = 0;\n```</think>```ts\nexport const a = 1;\n```',
      toolCalls: [{ function: { name: 'read_file', arguments: '{"path":"x"}' } }],
      finishReason: 'stop',
      promptTokens: null,
      completionTokens: null,
    };
    expect(candidateOf(getTask('str-01-word-wrap'), reply)).toContain('export const a = 1;');
    expect(candidateOf(getTask('tc-01-read-file'), reply)).toEqual([
      { name: 'read_file', arguments: { path: 'x' } },
    ]);
  });
});

describe('parseCli', () => {
  it('parses run', () => {
    const command = parseCli([
      'run',
      '--dir',
      'out',
      '--label',
      'A-8GB',
      '--role',
      'candidate',
      '--budget',
      '8',
      '--model',
      'candidate.gguf',
      '--base-url',
      'http://127.0.0.1:8080/v1',
      '--max-tokens',
      '2048',
      '--tasks',
      'str-01-word-wrap,tc-05-no-tool-needed',
      '--no-warmup',
    ]);
    expect(command).toEqual({
      command: 'run',
      dir: 'out',
      arm: { label: 'A-8GB', role: 'candidate', budgetGb: 8, model: 'candidate.gguf' },
      baseUrl: 'http://127.0.0.1:8080/v1',
      generation: { temperature: 0, maxTokens: 2048, seed: null },
      taskIds: ['str-01-word-wrap', 'tc-05-no-tool-needed'],
      requestTimeoutMs: undefined,
      onAnswerError: 'stop',
      warmup: false,
    });
  });

  it('parses report', () => {
    expect(
      parseCli([
        'report',
        '--dir',
        'out',
        '--verdict',
        'A-8GB:B-8GB',
        '--segment',
        'A-16GB:C-16GB',
      ]),
    ).toEqual({
      command: 'report',
      dir: 'out',
      verdicts: [['A-8GB', 'B-8GB']],
      segments: [['A-16GB', 'C-16GB']],
      title: undefined,
    });
  });

  it('refuses bad input', () => {
    expect(() => parseCli([])).toThrow(/usage/);
    expect(() => parseCli(['run', '--dir', 'out'])).toThrow(/--role is required/);
    expect(() => parseCli(['report', '--dir', 'out'])).toThrow(/at least one --verdict/);
    expect(() => parseCli(['report', '--dir', 'out', '--verdict', 'A'])).toThrow(/<label>:<label>/);
  });
});
