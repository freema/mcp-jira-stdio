import http from 'node:http';
import type { AddressInfo } from 'node:net';

// These tests run the real tool handlers and the real axios client against a local
// HTTP server, so they see the request Jira would receive and the text the MCP client
// would get. Nothing is mocked below the tool handler.

interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
  rawBody: string;
}

type Route = (req: RecordedRequest, hit: number) => { status: number; body?: any; headers?: any };

let server: http.Server;
let baseUrl: string;
let requests: RecordedRequest[] = [];
let routes: Record<string, Route> = {};
const hits: Record<string, number> = {};

function route(method: string, path: string, handler: Route): void {
  routes[`${method} ${path}`] = handler;
}

function requestsTo(method: string, path: string): RecordedRequest[] {
  return requests.filter((r) => r.method === method && r.path === path);
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const rawBody = Buffer.concat(chunks).toString('utf-8');
      let body: any = undefined;
      try {
        body = rawBody ? JSON.parse(rawBody) : undefined;
      } catch {
        body = undefined;
      }
      const recorded: RecordedRequest = {
        method: req.method ?? 'GET',
        path: url.pathname,
        query: url.searchParams,
        body,
        rawBody,
      };
      requests.push(recorded);
      const key = `${recorded.method} ${recorded.path}`;
      hits[key] = (hits[key] ?? 0) + 1;
      const handler = routes[key];
      const out = handler
        ? handler(recorded, hits[key]!)
        : { status: 404, body: { errorMessages: ['No endpoint'] } };
      res.writeHead(out.status, { 'Content-Type': 'application/json', ...(out.headers ?? {}) });
      res.end(out.body === undefined ? '' : JSON.stringify(out.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  requests = [];
  routes = {};
  for (const key of Object.keys(hits)) delete hits[key];
  // tests/setup.ts points the client at test.atlassian.net; the client is cached per
  // module instance, so reset the modules and point it at the local server.
  process.env.JIRA_BASE_URL = baseUrl;
  vi.resetModules();
});

const user = { accountId: 'acc-1', displayName: 'Jane Doe', emailAddress: 'jane@example.com' };

describe('search (POST /search/jql)', () => {
  const searchPath = '/rest/api/3/search/jql';

  // Like Jira: without `fields` the enhanced search returns ids only.
  function jiraSearch(req: RecordedRequest) {
    const withFields = Array.isArray(req.body?.fields) && req.body.fields.length > 0;
    const fields = withFields
      ? {
          summary: 'Login fails',
          status: { name: 'In Progress' },
          assignee: { displayName: 'Jane Doe' },
          priority: { name: 'High' },
        }
      : undefined;
    return {
      status: 200,
      body: {
        issues: [withFields ? { id: '10001', key: 'TEST-1', fields } : { id: '10001' }],
        isLast: false,
        nextPageToken: 'token-2',
      },
    };
  }

  it('sends the JQL unchanged, quotes and comparison operators included', async () => {
    route('POST', searchPath, jiraSearch);
    const { handleSearchIssues } = await import('../../src/tools/search-issues.js');

    const jql = 'status = "In Progress" AND created >= -7d AND summary ~ "it\'s <b>"';
    await handleSearchIssues({ jql });

    expect(requestsTo('POST', searchPath)).toHaveLength(1);
    expect(requestsTo('POST', searchPath)[0]!.body.jql).toBe(jql);
  });

  it('asks for the fields the result list shows when the caller names none', async () => {
    route('POST', searchPath, jiraSearch);
    const { handleSearchIssues } = await import('../../src/tools/search-issues.js');

    const result = await handleSearchIssues({ jql: 'project = TEST' });

    expect(requestsTo('POST', searchPath)[0]!.body.fields).toEqual([
      'summary',
      'status',
      'assignee',
      'priority',
      'issuetype',
      'updated',
    ]);
    const text = result.content[0]!.text;
    expect(text).toContain('**TEST-1** - Login fails');
    expect(text).toContain('Status: In Progress | Assignee: Jane Doe | Priority: High');
    expect(text).not.toContain('undefined');
  });

  it('keeps the fields the caller asked for', async () => {
    route('POST', searchPath, jiraSearch);
    const { handleSearchIssues } = await import('../../src/tools/search-issues.js');

    await handleSearchIssues({ jql: 'project = TEST', fields: ['summary', 'labels'] });

    expect(requestsTo('POST', searchPath)[0]!.body.fields).toEqual(['summary', 'labels']);
  });

  it('does not present the page size as the total when Jira returns no total', async () => {
    route('POST', searchPath, jiraSearch);
    const { handleSearchIssues } = await import('../../src/tools/search-issues.js');

    const text = (await handleSearchIssues({ jql: 'project = TEST' })).content[0]!.text;

    expect(text).not.toMatch(/Found 1 issue/);
    expect(text).toContain('Showing 1 issue(s) on this page');
    expect(text).toContain('token-2');
  });

  it('jira_get_my_issues also gets summary and status', async () => {
    route('POST', searchPath, jiraSearch);
    const { handleGetMyIssues } = await import('../../src/tools/get-my-issues.js');

    const text = (await handleGetMyIssues({})).content[0]!.text;

    expect(text).toContain('**TEST-1** - Login fails');
    expect(text).not.toContain('undefined');
  });
});

describe('issue types of a project', () => {
  const metaPath = '/rest/api/3/issue/createmeta/TEST/issuetypes';

  it('reads them from the create metadata endpoint, all pages', async () => {
    route('GET', metaPath, (req) => {
      const startAt = Number(req.query.get('startAt') ?? 0);
      const all = [
        { id: '1', name: 'Task', description: 'A task', subtask: false },
        { id: '2', name: 'Sub-task', description: 'A subtask', subtask: true },
      ];
      return {
        status: 200,
        body: { startAt, maxResults: 1, total: 2, issueTypes: all.slice(startAt, startAt + 1) },
      };
    });
    const { handleGetIssueTypes } = await import('../../src/tools/get-issue-types.js');

    const result = await handleGetIssueTypes({ projectKey: 'TEST' });

    expect(result.isError).toBeFalsy();
    expect(requestsTo('GET', '/rest/api/3/project/TEST/issuetype')).toHaveLength(0);
    expect(requestsTo('GET', metaPath)).toHaveLength(2);
    expect(result.content[0]!.text).toContain('Task');
    expect(result.content[0]!.text).toContain('Sub-task');
  });

  it('jira_create_subtask finds the subtask type and creates the issue', async () => {
    const parent = {
      id: '10001',
      key: 'TEST-1',
      fields: { summary: 'Parent', project: { key: 'TEST' } },
    };
    route('GET', '/rest/api/3/issue/TEST-1', () => ({ status: 200, body: parent }));
    route('GET', metaPath, () => ({
      status: 200,
      body: {
        startAt: 0,
        maxResults: 50,
        total: 2,
        issueTypes: [
          { id: '1', name: 'Task', subtask: false },
          { id: '2', name: 'Sub-task', subtask: true },
        ],
      },
    }));
    route('POST', '/rest/api/3/issue', () => ({
      status: 201,
      body: { id: '10002', key: 'TEST-2' },
    }));
    route('GET', '/rest/api/3/issue/TEST-2', () => ({
      status: 200,
      body: { id: '10002', key: 'TEST-2', fields: { summary: 'Child', project: { key: 'TEST' } } },
    }));
    const { handleCreateSubtask } = await import('../../src/tools/create-subtask.js');

    const result = await handleCreateSubtask({ parentIssueKey: 'TEST-1', summary: 'Child' });

    expect(result.isError).toBeFalsy();
    const created = requestsTo('POST', '/rest/api/3/issue');
    expect(created).toHaveLength(1);
    expect(created[0]!.body.fields.issuetype).toEqual({ id: '2' });
    expect(created[0]!.body.fields.parent).toEqual({ key: 'TEST-1' });
  });
});

describe('priorities', () => {
  it('reads them from /priority/search, all pages', async () => {
    route('GET', '/rest/api/3/priority/search', (req) => {
      const startAt = Number(req.query.get('startAt') ?? 0);
      const all = [
        { id: '1', name: 'High', description: 'Urgent' },
        { id: '2', name: 'Low', description: 'Later' },
      ];
      return {
        status: 200,
        body: {
          startAt,
          maxResults: 1,
          total: 2,
          isLast: startAt + 1 >= all.length,
          values: all.slice(startAt, startAt + 1),
        },
      };
    });
    const { handleGetPriorities } = await import('../../src/tools/get-priorities.js');

    const result = await handleGetPriorities({});

    expect(result.isError).toBeFalsy();
    expect(requestsTo('GET', '/rest/api/3/priority')).toHaveLength(0);
    expect(requestsTo('GET', '/rest/api/3/priority/search')).toHaveLength(2);
    expect(result.content[0]!.text).toContain('High');
    expect(result.content[0]!.text).toContain('Low');
  });
});

describe('retries and error results', () => {
  it('does not retry a 401 and marks the result as an error', async () => {
    route('GET', '/rest/api/3/issue/TEST-401', () => ({ status: 401, body: {} }));
    const { handleGetIssue } = await import('../../src/tools/get-issue.js');

    const result = await handleGetIssue({ issueKey: 'TEST-401' });

    expect(requestsTo('GET', '/rest/api/3/issue/TEST-401')).toHaveLength(1);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('Invalid Jira credentials');
  }, 15000);

  it('does not retry a 404', async () => {
    route('GET', '/rest/api/3/issue/TEST-404', () => ({ status: 404, body: {} }));
    const { handleGetIssue } = await import('../../src/tools/get-issue.js');

    const result = await handleGetIssue({ issueKey: 'TEST-404' });

    expect(requestsTo('GET', '/rest/api/3/issue/TEST-404')).toHaveLength(1);
    expect(result.isError).toBe(true);
  }, 15000);

  it('waits as long as Retry-After says on a 429, then retries the read', async () => {
    const issue = {
      id: '10429',
      key: 'TEST-429',
      fields: { summary: 'Busy', project: { key: 'TEST' } },
    };
    route('GET', '/rest/api/3/issue/TEST-429', (_req, hit) =>
      hit === 1
        ? { status: 429, body: {}, headers: { 'Retry-After': '0' } }
        : { status: 200, body: issue }
    );
    const { handleGetIssue } = await import('../../src/tools/get-issue.js');

    const started = Date.now();
    const result = await handleGetIssue({ issueKey: 'TEST-429' });

    expect(requestsTo('GET', '/rest/api/3/issue/TEST-429')).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(900);
    expect(result.isError).toBeFalsy();
  }, 15000);

  it('sends a comment once even when Jira answers 500', async () => {
    const path = '/rest/api/3/issue/TEST-1/comment';
    route('POST', path, () => ({ status: 500, body: { errorMessages: ['Internal error'] } }));
    const { handleAddComment } = await import('../../src/tools/add-comment.js');

    const result = await handleAddComment({ issueKey: 'TEST-1', body: 'Hello' });

    expect(requestsTo('POST', path)).toHaveLength(1);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('Internal error');
  }, 15000);

  it('retries a write that Jira refused with 429, since nothing was written', async () => {
    const path = '/rest/api/3/issue/TEST-1/comment';
    route('POST', path, (req, hit) =>
      hit === 1
        ? { status: 429, body: {}, headers: { 'Retry-After': '0' } }
        : {
            status: 201,
            body: {
              id: '501',
              author: user,
              body: req.body.body,
              created: '2026-12-01T10:00:00.000+0000',
            },
          }
    );
    const { handleAddComment } = await import('../../src/tools/add-comment.js');

    const result = await handleAddComment({ issueKey: 'TEST-1', body: 'Hello' });

    expect(requestsTo('POST', path)).toHaveLength(2);
    expect(result.isError).toBeFalsy();
  }, 15000);

  it('sends an attachment once even when Jira answers 500', async () => {
    const path = '/rest/api/3/issue/TEST-1/attachments';
    route('POST', path, () => ({ status: 500, body: { errorMessages: ['Internal error'] } }));
    const { handleAddAttachment } = await import('../../src/tools/add-attachment.js');

    const started = Date.now();
    const result = await handleAddAttachment({
      issueKey: 'TEST-1',
      filename: 'note.txt',
      content: Buffer.from('hello').toString('base64'),
    });

    expect(requestsTo('POST', path)).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.isError).toBe(true);
  }, 20000);
});

describe('jira_add_comment', () => {
  it('returns the text of the comment Jira stored, not [object Object]', async () => {
    const path = '/rest/api/3/issue/TEST-1/comment';
    route('POST', path, (req) => ({
      status: 201,
      body: {
        id: '500',
        author: user,
        body: req.body.body,
        created: '2026-12-01T10:00:00.000+0000',
        updated: '2026-12-01T10:00:00.000+0000',
      },
    }));
    const { handleAddComment } = await import('../../src/tools/add-comment.js');

    const result = await handleAddComment({ issueKey: 'TEST-1', body: 'Deployed to staging' });

    expect(result.isError).toBeFalsy();
    expect(typeof requestsTo('POST', path)[0]!.body.body).toBe('object');
    expect(result.content[0]!.text).toContain('Deployed to staging');
    expect(result.content[0]!.text).not.toContain('[object Object]');
  });
});
