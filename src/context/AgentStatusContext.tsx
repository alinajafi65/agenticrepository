import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface AgentLiveStatus {
  agent: string;
  state: string;
  tone: 'idle' | 'working' | 'memory' | 'ready';
  updatedAt: number;
}

interface AgentStatusContextValue {
  status: AgentLiveStatus;
  setAgentStatus: (agent: string, state: string, tone?: AgentLiveStatus['tone']) => void;
  resetAgentStatus: () => void;
}

const DEFAULT_STATUS: AgentLiveStatus = {
  agent: 'Studio Guide',
  state: 'Standby · Ready to help',
  tone: 'idle',
  updatedAt: Date.now(),
};

const AgentStatusContext = createContext<AgentStatusContextValue>({
  status: DEFAULT_STATUS,
  setAgentStatus: () => {},
  resetAgentStatus: () => {},
});

export function AgentStatusProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AgentLiveStatus>(DEFAULT_STATUS);

  const setAgentStatus = useCallback(
    (agent: string, state: string, tone: AgentLiveStatus['tone'] = 'working') => {
      setStatus({
        agent,
        state,
        tone,
        updatedAt: Date.now(),
      });
    },
    []
  );

  const resetAgentStatus = useCallback(() => {
    setStatus({ ...DEFAULT_STATUS, updatedAt: Date.now() });
  }, []);

  const value = useMemo(
    () => ({ status, setAgentStatus, resetAgentStatus }),
    [status, setAgentStatus, resetAgentStatus]
  );

  return <AgentStatusContext.Provider value={value}>{children}</AgentStatusContext.Provider>;
}

export function useAgentStatus(): AgentStatusContextValue {
  return useContext(AgentStatusContext);
}
