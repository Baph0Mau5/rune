// War Rig > MochiNet: a placeholder for 0S3NSE to build out.
// A MochiNet S3 core has no link to a host of its own (no Bluetooth service, its USB console is a GPIO
// monitor); MochiBridge speaks GhostLink, which desktop/ghostlink.js already reads. Protocol notes and
// where the code goes: docs/protocols/mochinet-and-umbravox.md. umbravox/views.tsx is a working example
// of a GhostLink core tab.
import React from 'react';
import { Body, Cell, Heading, Panel, Screen } from '../hudkit';

export function MochiNetView() {
  return (
    <Screen>
      <Cell flex={1}>
        <Panel style={{ gap: 10 }}>
          <Heading>MOCHINET</Heading>
          <Body>Coming soon.</Body>
          <Body mute small>MochiNet support is being built by its developer, 0S3NSE. This tab will show MochiNet cores and the Piglet nodes under them.</Body>
        </Panel>
      </Cell>
    </Screen>
  );
}
