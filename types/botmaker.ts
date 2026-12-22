/**
 * Types for Botmaker API v2 (List and Search chats, ChatsPage response).
 * @see api-botmaker.json components/schemas ChatReferenceRes, ChatWithMessagesResponse, ChatsPage
 */

export interface ChatReferenceRes {
  chatId: string;
  channelId: string;
  contactId: string;
}

export interface ChatWithMessagesResponse {
  chat: ChatReferenceRes;
  creationTime?: string;
  lastSessionCreationTime?: string;
  externalId?: string;
  firstName?: string;
  lastName?: string;
  country?: string;
  email?: string;
  whatsAppWindowCloseDatetime?: string;
  variables?: Record<string, string>;
  tags?: string[];
  queueId?: string;
  agentId?: string;
  onHoldAgentId?: string;
  lastUserMessageDatetime?: string;
  listMessagesURL?: string;
  isBanned?: boolean;
  isTester?: boolean;
  isBotMuted?: boolean;
  /**
   * Campo del dashboard (no viene de Botmaker): resultado de atribuir la venta
   * del snapshot (`variables.monto_venta`) al rango filtrado usando la fecha
   * real de asignación de monto_venta (/chats/variables). Ver lib/sale-attribution.
   */
  saleAttribution?: SaleAttribution;
}

/**
 * - in_range: la asignación de monto_venta cae dentro del rango → cuenta como venta.
 * - other_period: la venta es de otro período (fecha verificada o estimada fuera
 *   del rango, o cargada antes de la ventana de 31 días y el rango está dentro
 *   de la ventana, o el historial de sesiones la ubica fuera del rango).
 * - unverifiable: cargada antes de la ventana de 31 días, el rango llega a fechas
 *   anteriores a la ventana y el historial de sesiones no alcanza para ubicarla.
 * - error: falló la consulta a Botmaker (/chats/variables o /sessions).
 * Solo in_range cuenta como venta; en los demás casos se quita monto_venta.
 */
export type SaleAttributionStatus =
  | "in_range"
  | "other_period"
  | "unverifiable"
  | "error";

export interface SaleAttribution {
  status: SaleAttributionStatus;
  /** Fecha (ISO) de la asignación de monto_venta, si se pudo verificar o estimar. */
  date?: string;
  /**
   * true si la fecha sale del historial de sesiones (inicio de la sesión donde
   * apareció monto_venta) y no de /chats/variables.
   */
  estimated?: boolean;
  /** monto_venta del snapshot, tal como venía de Botmaker. */
  snapshotAmount: string;
}

export interface ChatsPage {
  nextPage: string | null;
  items: ChatWithMessagesResponse[];
}

/**
 * Agent Metrics (List Agents metrics) - by conversation.
 * @see api-botmaker.json /dashboards/agent-metrics, DashboardMetricsPage
 */
export interface AgentMetricsItem {
  chatId: string;
  agentId?: string;
  agentName?: string;
  typification?: string;
  sessionCreationTime?: string;
  closedTime?: string;
  queue?: string;
  avgAttendingTime?: string;
  avgResponseTime?: string;
  openSessions?: string;
  closedSessions?: string;
  onHold?: string;
  operatorResponses?: string;
  fromOpAssignedToOpFirstResponse?: string;
  sessionTransferIn?: string;
  sessionTransferOut?: string;
  closedWithNoMessages?: string;
  agentTimeout?: string;
  userTimeout?: string;
  sessionTimeout?: string;
  conversationLink?: string;
  [key: string]: unknown;
}

export interface AgentMetricsPage {
  nextPage: string | null;
  items: AgentMetricsItem[];
}

export interface SessionItem {
  id: string;
  creationTime?: string;
  startingCause?: string;
  chat: {
    chat: {
      chatId: string;
      channelId?: string;
      contactId?: string;
    };
    creationTime?: string;
    lastSessionCreationTime?: string;
    firstName?: string;
    lastName?: string;
  };
}

export interface SessionsPage {
  nextPage: string | null;
  items: SessionItem[];
}

/**
 * Agent list item from GET /agents (List agents).
 * @see api-botmaker.json AgentResponse, AgentsPage
 */
export interface AgentListItem {
  id: string;
  email?: string;
  name?: string;
  alias?: string;
  isOnline?: boolean;
  status?: string;
  role?: string;
  queues?: string[];
  slots?: number;
  priority?: string;
  groups?: string[];
  additionalInfo?: Record<string, unknown>;
  creationTime?: string;
}

export interface AgentsListPage {
  nextPage?: string | null;
  items?: AgentListItem[];
}

/**
 * One period an agent spent in a state, from GET /dashboards/agent-performance
 * ("Productividad de agentes"). `checkin` is the moment the agent entered the
 * state, i.e. a state change.
 * @see api-botmaker.json /dashboards/agent-performance
 */
export interface AgentPerformanceItem {
  agentEmail?: string;
  agentName?: string;
  role?: string;
  queue?: string[];
  state?: string;
  checkin?: string;
  checkout?: string;
}

/**
 * Aggregated metrics per agent (from AgentMetricsItem[] grouped by agentId).
 */
export interface AgentSummary {
  agentId: string;
  agentName: string;
  queue: string;
  totalConversations: number;
  closedConversations: number;
  openConversations: number;
  onHold: number;
  avgFirstResponseMs: number;
  avgAttendingTimeMs: number;
  totalResponses: number;
  transfersIn: number;
  transfersOut: number;
  closedWithNoMessages: number;
  timeouts: number;
  typifications: Record<string, number>;
  topTypification: string;
  /** From GET /agents (list agents). */
  isOnline?: boolean;
  /** From GET /agents (list agents). */
  status?: string;
}

export interface MessageResponse {
  id?: string;
  creationTime?: string;
  from?: "bot" | "user" | "agent";
  agentId?: string;
  queueId?: string;
  sessionCreationTime?: string;
  sessionId?: string;
  chat: ChatReferenceRes;
}

export interface MessagesPage {
  nextPage?: string | null;
  items?: MessageResponse[];
}
