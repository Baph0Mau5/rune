// The cells store as a React hook.
import { useEffect, useState } from 'react';
import { CellState, getCells, subscribeCells } from './store';

export function useCells(): CellState {
  const [s, setS] = useState<CellState>(getCells());
  useEffect(() => subscribeCells(setS), []);
  return s;
}
