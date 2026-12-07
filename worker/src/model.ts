// The model call. A stub until stage 3.4 wires AI Gateway → Claude Haiku; tests replace
// `model.call` to count calls and to set the cost a call books.

export interface ModelResult {
  response: Response;
  /** What the call actually cost, in nano-dollars, from the API's `usage`. */
  costNusd: number;
}

export interface ModelInput {
  message: string;
}

export const model: { call(input: ModelInput): Promise<ModelResult> } = {
  async call() {
    return {
      response: Response.json({ error: "not implemented" }, { status: 501 }),
      costNusd: 0,
    };
  },
};
