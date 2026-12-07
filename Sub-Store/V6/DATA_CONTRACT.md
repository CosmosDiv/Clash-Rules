# P5 Native Data Contract

Native operational state is stored in Sub-Store Files. The public source tree contains only schemas, fixed algorithms, templates, and synthetic fixtures; real subscriptions, connection definitions, identity material, and generated client configurations remain in the user's private Sub-Store instance.

## Private records

P5 Native Private Store holds A1 raw nodes, A2 normalized nodes, source registry, identity material, last-good state, and refresh/detection evidence. It is a private runtime record and must not be exported to the public repository.

## Sanitized A2

P5 Native A2 uses p3-a2/v1. Nodes have stable nodeId and sourceId values plus display name, region, multiplier, structured attributes, quality, network identity, availability, and optional measurement time. When identical connection identities carry different original names, optional originalNames preserves all distinct logical remarks for search and rules. A2 contains no connection endpoints, UUIDs, passwords, protocol secrets, or subscription URLs. Unmeasured attributes remain UNTESTED or absent.

## Group configuration

P5 Native Group Config uses p3-group-config/v1 between P3_GROUP_CONFIG_BEGIN/END markers. Only JSON data inside the markers is parsed. The fixed Group Engine validates groups, selectors, operations, and chain references.

Rule precedence is default, source, condition, then exact node. remove and only restrictions remain explicit; hard runtime safety limits apply independently of user-assigned purposes.

## Artifact B and client outputs

Artifact B contains group membership, ordered references, exclusions, warnings, and chain dependencies. Generation validates all four templates before updating Sub-Store Files. A failed generation keeps the last-good outputs.

The four client files contain private connection definitions after generation. Serve them only through the user's private Sub-Store instance.

## Backup and migration

Use Sub-Store's native backup for subscriptions and Native Files. On Sub-Store 2.44.39, the source code stores custom optimistic subscription cache bodies separately in the Node runtime's root.json; a native application-data export may not include this runtime file. If preserving airport cache bodies during VPS migration is required, make a separate private backup of the complete Sub-Store data directory and restore it alongside the native backup. Do not publish either backup. Actual private-data restoration is not part of this release verification.
