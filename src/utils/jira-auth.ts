import axios, { AxiosInstance, AxiosRequestConfig } from 'axios';
import FormData from 'form-data';
import { JiraAuthConfig, RetryConfig } from '../types/common.js';
import { JIRA_CONFIG, ERROR_MESSAGES } from '../config/constants.js';
import { createLogger } from './logger.js';
// keep client simple to match test expectations

let jiraClient: AxiosInstance | null = null;
let jiraMultipartClient: AxiosInstance | null = null;
const log = createLogger('jira-auth');

// Gives the common failures a readable message. The response, the error code and the
// request stay on the error: the retry loop needs the status and the Retry-After header.
function describeError(error: any): any {
  const status = error?.response?.status;
  let message: string | undefined;

  if (status === 401) {
    message = ERROR_MESSAGES.INVALID_CREDENTIALS;
  } else if (status === 404) {
    message = 'Resource not found or insufficient permissions';
  } else if (status === 429) {
    message = ERROR_MESSAGES.RATE_LIMIT_EXCEEDED;
  } else if (!error?.response) {
    message = ERROR_MESSAGES.NETWORK_ERROR;
  }

  if (!message) return error;

  const described: any = new Error(message);
  described.response = error?.response;
  described.code = error?.code;
  described.config = error?.config;
  described.cause = error;
  return described;
}

// Whether a failed request may be sent again.
function mayRetry(error: any, readOnly: boolean): boolean {
  const status = error?.response?.status;

  // Jira refused the request before doing anything; safe for writes too.
  if (status === 429) return true;

  // Other client errors will fail the same way again.
  if (status >= 400 && status < 500) return false;

  // A server error or a lost connection: the request may have been carried out, so
  // only a request that changes nothing is sent again. Repeating a write can create a
  // second comment or issue.
  return readOnly;
}

// How long to wait before the next attempt. Retry-After (seconds) wins when present.
function retryDelayMs(error: any, attempt: number, retryDelay: number): number {
  const retryAfterHeader = error?.response?.headers?.['retry-after'];
  if (retryAfterHeader !== undefined && retryAfterHeader !== null && retryAfterHeader !== '') {
    const seconds = Number(retryAfterHeader);
    return Number.isNaN(seconds) ? retryDelay : Math.max(0, seconds * 1000);
  }
  const base = retryDelay * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * (retryDelay / 2));
  return base + jitter;
}

export function validateAuth(): JiraAuthConfig {
  const baseUrl = process.env.JIRA_BASE_URL;
  const email = process.env.JIRA_EMAIL;
  const apiToken = process.env.JIRA_API_TOKEN;

  if (!baseUrl || !email || !apiToken) {
    throw new Error(ERROR_MESSAGES.AUTH_REQUIRED);
  }

  // Normalize base URL
  const normalizedBaseUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;

  return {
    baseUrl: normalizedBaseUrl,
    email,
    apiToken,
  };
}

export function getAuthenticatedClient(): AxiosInstance {
  if (jiraClient) {
    return jiraClient;
  }

  const auth = validateAuth();

  jiraClient = axios.create({
    baseURL: `${auth.baseUrl}${JIRA_CONFIG.BASE_PATH}`,
    timeout: JIRA_CONFIG.DEFAULT_TIMEOUT,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    auth: {
      username: auth.email,
      password: auth.apiToken,
    },
  });

  // Add request interceptor for logging
  jiraClient.interceptors.request.use(
    (config) => {
      log.debug(`Request: ${config.method?.toUpperCase()} ${config.baseURL}${config.url}`);
      return config;
    },
    (error) => {
      log.error('Request error:', error);
      return Promise.reject(error);
    }
  );

  // Add response interceptor for error handling
  jiraClient.interceptors.response.use(
    (response) => {
      log.debug(`Response: ${response.status} ${response.config.url}`);
      return response;
    },
    (error) => {
      log.error(`Jira API error: ${error.response?.status} ${error.config?.url}`);

      return Promise.reject(describeError(error));
    }
  );

  return jiraClient;
}

export async function makeJiraRequest<T = any>(
  config: AxiosRequestConfig,
  retryConfig: RetryConfig = {
    maxRetries: JIRA_CONFIG.MAX_RETRIES,
    retryDelay: JIRA_CONFIG.RETRY_DELAY,
  }
): Promise<T> {
  const client = getAuthenticatedClient();
  const method = (config.method ?? 'GET').toUpperCase();
  const readOnly = retryConfig.readOnly ?? (method === 'GET' || method === 'HEAD');
  let lastError: any;

  for (let attempt = 0; attempt <= retryConfig.maxRetries; attempt++) {
    try {
      const response = await client.request<T>(config);
      return response.data;
    } catch (error: any) {
      lastError = error;

      if (!mayRetry(error, readOnly)) {
        break;
      }

      // Don't retry if custom condition fails
      if (retryConfig.retryCondition && !retryConfig.retryCondition(error)) {
        break;
      }

      // Don't retry on last attempt
      if (attempt === retryConfig.maxRetries) {
        break;
      }

      const delayMs = retryDelayMs(error, attempt, retryConfig.retryDelay);
      log.warn(
        `Retrying request in ${delayMs}ms (attempt ${attempt + 1}/${retryConfig.maxRetries})`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

export async function testConnection(): Promise<boolean> {
  try {
    await makeJiraRequest({
      method: 'GET',
      url: '/myself',
    });
    return true;
  } catch (error) {
    log.error('Connection test failed:', error);
    return false;
  }
}

export function getMultipartClient(): AxiosInstance {
  if (jiraMultipartClient) {
    return jiraMultipartClient;
  }

  const auth = validateAuth();

  jiraMultipartClient = axios.create({
    baseURL: `${auth.baseUrl}${JIRA_CONFIG.BASE_PATH}`,
    timeout: JIRA_CONFIG.DEFAULT_TIMEOUT,
    headers: {
      Accept: 'application/json',
      'X-Atlassian-Token': 'no-check',
    },
    auth: {
      username: auth.email,
      password: auth.apiToken,
    },
  });

  // Add request interceptor for logging
  jiraMultipartClient.interceptors.request.use(
    (config) => {
      log.debug(
        `Multipart Request: ${config.method?.toUpperCase()} ${config.baseURL}${config.url}`
      );
      return config;
    },
    (error) => {
      log.error('Multipart request error:', error);
      return Promise.reject(error);
    }
  );

  // Add response interceptor for error handling
  jiraMultipartClient.interceptors.response.use(
    (response) => {
      log.debug(`Multipart Response: ${response.status} ${response.config.url}`);
      return response;
    },
    (error) => {
      log.error(`Jira API multipart error: ${error.response?.status} ${error.config?.url}`);

      return Promise.reject(describeError(error));
    }
  );

  return jiraMultipartClient;
}

// One attempt only: the form data is a stream that has been read once it is sent, and
// an upload that reached Jira may have been stored even when the answer was an error.
export async function makeMultipartRequest<T = any>(url: string, formData: FormData): Promise<T> {
  const client = getMultipartClient();
  const response = await client.post<T>(url, formData, {
    headers: {
      ...formData.getHeaders(),
    },
  });
  return response.data;
}
