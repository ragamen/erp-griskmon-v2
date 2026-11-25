import { useContext } from 'react';
import { AppContext, EMPTY_APP_CONTEXT } from './AppContext';

export function useApp() {
  return useContext(AppContext) || EMPTY_APP_CONTEXT;
}
