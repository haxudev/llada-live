export const models = ['gpt-61-terra', 'gpt-63-astra', 'gpt-6-luna', 'local-demo', 'mistral-5-nano'] as const;
export type ModelId = (typeof models)[number];
export type Status =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';
export const finished: Status[] = ['completed', 'failed', 'cancelled', 'interrupted'];
export type Delegation = { voiceSessionId: string; delegationId: string };
export type Step = { at: number; title: string; kind: 'info' | 'tool' | 'approval' | 'denied' };
export type TurnKind = 'new' | 'follow' | 'replace' | 'interrupt' | 'reset';
export interface AgentTask extends Partial<Delegation> {
  topicId?: string;
  turnKind?: TurnKind;
  supersedes?: boolean;
  id: string;
  instruction: string;
  model: ModelId;
  status: Status;
  steps: Step[];
  progress: string;
  result?: string;
  error?: string;
  partial?: string;
  createdAt: number;
  updatedAt: number;
  rounds: number;
  tokens: number;
  cost?: number;
  additions: string[];
  references: string[];
  remainingMs: number;
}
export interface Approval {
  id: string;
  taskId: string;
  title: string;
  target: string;
  preview: string;
  kind: 'model' | 'data' | 'operation' | 'voice';
}
export type McpConfig = { name: string; type: 'stdio' | 'http'; target: string; args: string[] };
export interface Service extends McpConfig {
  id: string;
  state: 'off' | 'connecting' | 'ready' | 'error';
  error?: string;
  tools: { name: string; description: string; enabled: boolean }[];
}
export type Memory = { id: string; text: string; createdAt: number };
export interface Snapshot {
  tasks: AgentTask[];
  approvals: Approval[];
  memories: Memory[];
  services: Service[];
  root: string;
  model: ModelId;
  desktopApps: string[];
  localReady: boolean;
}
export type Command =
  | { type: 'editVoice'; id: string; instruction: string }
  | { type: 'submit'; instruction: string; delegation?: Delegation }
  | { type: 'cancel' | 'resume' | 'forget' | 'connect' | 'disconnect' | 'remove'; id: string }
  | { type: 'append'; id: string; text: string }
  | { type: 'decide'; id: string; allow: boolean }
  | { type: 'remember'; text: string }
  | { type: 'model'; model: ModelId }
  | { type: 'chooseRoot' | 'clearRoot' }
  | { type: 'register'; config: McpConfig }
  | { type: 'authorizeApp'; app: string; enabled: boolean }
  | { type: 'toggle'; id: string; tool: string; enabled: boolean };
export interface ClientApi {
  snapshot(): Promise<Snapshot>;
  act(cmd: Command): Promise<string | undefined>;
  subscribe(cb: (value: Snapshot) => void): () => void;
  voiceTicket(local?: boolean): Promise<string | null>;
  delivered(taskId: string): void;
  voiceState(busy: boolean): void;
  onHangup(handler: () => void): () => void;
}
export const desktopApps = ['记事本', '计算器', '文件资源管理器'] as const;
export const taskStates: Record<Status, string> = {
  queued: '排队中',
  running: '执行中',
  waiting_approval: '待确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
};
