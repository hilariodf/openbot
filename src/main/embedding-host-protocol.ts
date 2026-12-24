export type EmbeddingHostRequest =
  | { readonly id: number; readonly type: "embed"; readonly texts: readonly string[]; readonly model?: string }
  | { readonly id: number; readonly type: "ping" };

export type EmbeddingHostResponse =
  | {
      readonly id: number;
      readonly type: "embed-result";
      readonly ok: true;
      readonly model: string;
      readonly vectors: readonly (readonly number[])[];
    }
  | {
      readonly id: number;
      readonly type: "embed-result";
      readonly ok: false;
      readonly reason: string;
    }
  | {
      readonly id: number;
      readonly type: "pong";
      readonly available: boolean;
      readonly model: string;
      readonly reason?: string;
    };

export interface EmbeddingHostProcess {
  send(request: EmbeddingHostRequest): void;
  onResponse(listener: (response: EmbeddingHostResponse) => void): void;
  onExit(listener: () => void): void;
  kill(): void;
}
