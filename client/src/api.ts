import axios, { type InternalAxiosRequestConfig } from "axios";
import { useSession } from "./store";

export const api = axios.create({
  baseURL: "/api",
  withCredentials: true
});

let refreshRequest: Promise<string> | null = null;
type RetriableConfig = InternalAxiosRequestConfig & { _pixoraRetried?: boolean };

api.interceptors.request.use((request) => {
  const token = useSession.getState().accessToken;
  if (token) request.headers.Authorization = `Bearer ${token}`;
  return request;
});

api.interceptors.response.use(undefined, async (error: unknown) => {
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

export function errorMessage(error: unknown) {
  if (axios.isAxiosError<{ error?: string }>(error)) {
    if (!error.response) return "Pixora couldn’t reach its API. Please check that the server is running.";
    return error.response.data?.error ?? "We couldn't complete that request. Please try again.";
  }
  return "Something went wrong. Please try again.";
}
