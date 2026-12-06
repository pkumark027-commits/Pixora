import axios, { type InternalAxiosRequestConfig } from "axios";
import { useSession } from "./store";

export const api = axios.create({
  baseURL: "/api",
  withCredentials: true
});

const apiUnavailableMessage = "Pixora's API is not deployed. Account features are unavailable.";
let refreshRequest: Promise<string> | null = null;
type RetriableConfig = InternalAxiosRequestConfig & { _pixoraRetried?: boolean };

api.interceptors.request.use((request) => {
  const token = useSession.getState().accessToken;
  if (token) request.headers.Authorization = `Bearer ${token}`;
  return request;
});

api.interceptors.response.use((response) => {
  const contentType = response.headers["content-type"];
  if (typeof contentType === "string" && contentType.includes("text/html")) {
    throw new Error(apiUnavailableMessage);
  }
  return response;
}, async (error: unknown) => {
  if (!axios.isAxiosError(error)) return Promise.reject(error);
  const original = error.config as RetriableConfig | undefined;
  const authEndpoint = original?.url?.startsWith("/auth/");
  if (error.response?.status !== 401 || !original || original._pixoraRetried || authEndpoint) {
    return Promise.reject(error);
  }

  original._pixoraRetried = true;
  try {
    refreshRequest ??= api.post("/auth/refresh")
      .then(({ data }) => {
        useSession.getState().setSession(data.user, data.accessToken);
        return data.accessToken as string;
      })
      .finally(() => { refreshRequest = null; });
    const token = await refreshRequest;
    original.headers.Authorization = `Bearer ${token}`;
    return api(original);
  } catch (refreshError) {
    useSession.getState().clearSession();
    return Promise.reject(refreshError);
  }
});

function responseMessage(payload: unknown): string | undefined {
  if (typeof payload === "string") return payload;
  if (!payload || typeof payload !== "object") return undefined;

  const response = payload as { error?: unknown; message?: unknown };
  if (typeof response.error === "string") return response.error;
  const nestedMessage = responseMessage(response.error);
  if (nestedMessage) return nestedMessage;
  return typeof response.message === "string" ? response.message : undefined;
}

export function errorMessage(error: unknown) {
  if (error instanceof Error && error.message === apiUnavailableMessage) return apiUnavailableMessage;
  if (axios.isAxiosError(error)) {
    if (!error.response) return "Pixora couldn’t reach its API. Please check that the server is running.";
    return responseMessage(error.response.data) ?? "We couldn't complete that request. Please try again.";
  }
  return "Something went wrong. Please try again.";
}
