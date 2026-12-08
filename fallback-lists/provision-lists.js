/*
 * Access Approvals – fallback package: SharePoint list provisioning
 * ------------------------------------------------------------------
 * What it does
 *   Creates the AA_* lists (Microsoft Lists) with typed columns, an indexed
 *   ItemKey column for upserts, a sensible default view per list, the
 *   AA_Imports document library with its folders, and seeds AA_Roles and
 *   AA_Settings with the defaults from docs/data-model.md.
 *
 * How to run (no admin rights needed – "Edit"/member or "Full control"/owner on the site)
 *   1. Open the SharePoint site in Edge or Chrome (any page of the site, e.g. its home page
 *      or Site contents).
 *   2. Press F12 -> "Console" tab.
 *   3. Paste the whole file and press Enter. (Chrome/Edge may ask you to type
 *      "allow pasting" first – that is a browser safety prompt, not part of this script.)
 *   4. Confirm the site in the dialog. Watch the log. Re-running is safe: existing lists,
 *      columns, folders and seed rows are skipped; nothing is deleted or overwritten.
 *
 * Security
 *   - Uses only your own browser session against the same site (SharePoint REST API).
 *   - No passwords, secrets or tokens are read, stored or sent anywhere else.
 *   - The lists hold metadata only. Never put credentials into any list column.
 */
(async function provisionAccessApprovals() {
  'use strict';

  // ---------------------------------------------------------------- settings
  const CONFIG = {
    dryRun: false,               // true = only log what would be created
    createImportLibrary: true,   // AA_Imports library + folders for the import flow
    importLibrary: 'AA_Imports',
    importFolders: ['rotation', 'request', 'access', '_processed', '_failed', '_scripts'],
    seedDefaults: true,          // seed AA_Roles and AA_Settings
    addToQuickLaunch: ['AA_Rotations', 'AA_Requests', 'AA_Access'],
  };

  // ---------------------------------------------------------------- schema
  // Internal column names follow docs/data-model.md exactly. Display names are friendly.
  const F = {
    text: (name, title, o) => Object.assign({ name, title, type: 'Text' }, o),
    note: (name, title, o) => Object.assign({ name, title, type: 'Note' }, o),
    date: (name, title, o) => Object.assign({ name, title, type: 'Date' }, o),
    dateTime: (name, title, o) => Object.assign({ name, title, type: 'DateTime' }, o),
    choice: (name, title, choices, o) => Object.assign({ name, title, type: 'Choice', choices }, o),
    multi: (name, title, choices, o) => Object.assign({ name, title, type: 'MultiChoice', choices }, o),
    number: (name, title, o) => Object.assign({ name, title, type: 'Number' }, o),
    bool: (name, title, o) => Object.assign({ name, title, type: 'Boolean' }, o),
  };
  const ITEMKEY_UNIQUE = F.text('ItemKey', 'Item key', { indexed: true, unique: true });
  const ITEMKEY_INDEXED = F.text('ItemKey', 'Item key', { indexed: true });
  const IMPORT_META = [
    F.text('assignedTo', 'Assigned to'),
    F.text('sourceName', 'Source'),
    F.dateTime('lastImportedAt', 'Last imported'),
    F.bool('inLatestImport', 'In latest import', { defaultValue: true }),
  ];
  const DEFAULT_ROLE_NAMES = ['Social Media Lead', 'Security Officer', 'Communications Manager', 'Platform Admin'];

  const LISTS = [
    {
      title: 'AA_Rotations',
      description: 'Access Approvals – credential rotation schedule. Metadata only; never store passwords.',
      fields: [
        ITEMKEY_UNIQUE,
        F.text('account', 'Account'),
        F.text('platform', 'Platform'),
        F.text('spokesperson', 'Spokesperson'),
        F.text('owner', 'Owner'),
        F.date('lastRotated', 'Last rotated'),
        F.date('nextDue', 'Next due'),
        F.text('status', 'Source status'),
        F.text('sourceRef', 'Source ref'),
      ].concat(IMPORT_META),
      view: ['LinkTitle', 'platform', 'spokesperson', 'owner', 'nextDue', 'lastRotated', 'status', 'assignedTo'],
      orderBy: { field: 'nextDue', ascending: true },
    },
    {
      title: 'AA_Requests',
      description: 'Access Approvals – access requests waiting for approval (imported from the source tool).',
      fields: [
        ITEMKEY_UNIQUE,
        F.text('requestId', 'Request ID'),
        F.text('account', 'Account'),
        F.text('platform', 'Platform'),
        F.text('requestType', 'Request type'),
        F.text('requestedFor', 'Requested for'),
        F.text('requestedBy', 'Requested by'),
        F.date('requestedAt', 'Requested at'),
        F.choice('status', 'Status', ['pending', 'approved', 'rejected', 'done', 'other'], { defaultValue: 'pending' }),
        F.text('approver', 'Approver (source)'),
        F.date('dueBy', 'Due by'),
        F.choice('approvalState', 'Approval flow state',
          ['notStarted', 'inProgress', 'decided', 'timedOut', 'noApprover'], { defaultValue: 'notStarted' }),
      ].concat(IMPORT_META),
      view: ['LinkTitle', 'account', 'platform', 'requestType', 'requestedFor', 'requestedAt', 'status', 'approvalState', 'approver', 'dueBy'],
      orderBy: { field: 'requestedAt', ascending: true },
    },
    {
      title: 'AA_Access',
      description: 'Access Approvals – who has access to which account, and until when.',
      fields: [
        ITEMKEY_UNIQUE,
        F.text('person', 'Person'),
        F.text('account', 'Account'),
        F.text('platform', 'Platform'),
        F.text('accessRole', 'Access role'),
        F.date('grantedAt', 'Granted at'),
        F.date('expiresAt', 'Expires at'),
        F.text('grantedBy', 'Granted by'),
      ].concat(IMPORT_META),
      view: ['LinkTitle', 'account', 'platform', 'accessRole', 'expiresAt', 'grantedAt', 'grantedBy', 'assignedTo'],
      orderBy: { field: 'expiresAt', ascending: true },
    },
    {
      title: 'AA_People',
      description: 'Access Approvals – team members, e-mail addresses and approver roles.',
      fields: [
        F.text('personName', 'Name'),
        F.text('email', 'E-mail'),
        F.multi('roles', 'Roles', DEFAULT_ROLE_NAMES, { fillIn: true }),
      ],
      view: ['LinkTitle', 'email', 'roles'],
      orderBy: { field: 'Title', ascending: true },
    },
    {
      title: 'AA_Roles',
      description: 'Access Approvals – approver roles. requestTypes / platforms: semicolon-separated, * = all.',
      fields: [
        F.text('roleId', 'Role ID'),
        F.text('roleName', 'Role name'),
        F.note('roleDescription', 'Description'),
        F.text('requestTypes', 'Request types'),
        F.text('platforms', 'Platforms'),
      ],
      view: ['LinkTitle', 'roleId', 'requestTypes', 'platforms', 'roleDescription'],
      orderBy: { field: 'Title', ascending: true },
    },
    {
      title: 'AA_Settings',
      description: 'Access Approvals – settings as key/value rows. Values are plain text or JSON.',
      fields: [
        F.text('settingKey', 'Key', { indexed: true }),
        F.note('settingValue', 'Value'),
        F.note('settingDescription', 'Description'),
      ],
      view: ['LinkTitle', 'settingValue', 'settingDescription'],
      orderBy: { field: 'Title', ascending: true },
    },
    {
      title: 'AA_Aliases',
      description: 'Access Approvals – alias -> canonical account name (joins the same account across tools).',
      fields: [
        F.text('alias', 'Alias'),
        F.text('canonical', 'Canonical account'),
      ],
      view: ['LinkTitle', 'canonical'],
      orderBy: { field: 'Title', ascending: true },
    },
    {
      title: 'AA_ImportLog',
      description: 'Access Approvals – one row per processed export file (written by the import flow).',
      fields: [
        F.text('source', 'Source'),
        F.choice('kind', 'Kind', ['rotation', 'request', 'access']),
        F.dateTime('importedAt', 'Imported at'),
        F.text('importedBy', 'Imported by'),
        F.text('fileName', 'File name'),
        F.number('rowCount', 'Rows'),
        F.number('createdCount', 'Created'),
        F.number('updatedCount', 'Updated'),
        F.number('skippedCount', 'Skipped'),
        F.choice('importStatus', 'Result', ['success', 'partial', 'failed']),
        F.note('message', 'Message'),
      ],
      view: ['LinkTitle', 'kind', 'source', 'importedAt', 'importedBy', 'rowCount', 'createdCount', 'updatedCount', 'skippedCount', 'importStatus', 'message'],
      orderBy: { field: 'importedAt', ascending: false },
    },
    {
      title: 'AA_Notes',
      description: 'Access Approvals – team notes per item (ItemKey). Created date = built-in Created column.',
      fields: [
        ITEMKEY_INDEXED,
        F.note('noteText', 'Note'),
        F.text('authorName', 'Author'),
      ],
      view: ['ItemKey', 'noteText', 'authorName', 'Created'],
      orderBy: { field: 'Created', ascending: false },
    },
    {
      title: 'AA_Decisions',
      description: 'Access Approvals – approval outcomes. A decision must still be mirrored in the source tool.',
      fields: [
        ITEMKEY_INDEXED,
        F.text('requestId', 'Request ID'),
        F.choice('decision', 'Decision', ['approved', 'rejected']),
        F.note('comment', 'Comment'),
        F.text('decidedBy', 'Decided by'),
        F.text('decidedByEmail', 'Decided by (e-mail)'),
        F.dateTime('decidedAt', 'Decided at'),
        F.bool('mirroredInSource', 'Mirrored in source tool', { defaultValue: false }),
      ],
      view: ['LinkTitle', 'ItemKey', 'decision', 'decidedBy', 'decidedAt', 'comment', 'mirroredInSource'],
      orderBy: { field: 'decidedAt', ascending: false },
    },
  ];

  const sourceDefault = (kind, fields) => JSON.stringify({
    sourceId: kind,
    sourceName: kind.charAt(0).toUpperCase() + kind.slice(1) + ' export',
    dateOrder: 'DMY',
    mapping: fields.reduce((m, f) => { m[f] = f; return m; }, {}),
    statusMap: {},
  });

  const SEED = {
    AA_Roles: {
      keyField: 'roleId',
      rows: [
        { Title: 'Social Media Lead', roleId: 'social-media-lead', roleName: 'Social Media Lead',
          roleDescription: 'May approve all request types on all platforms.', requestTypes: '*', platforms: '*' },
        { Title: 'Security Officer', roleId: 'security-officer', roleName: 'Security Officer',
          roleDescription: 'May approve all request types.', requestTypes: '*', platforms: '*' },
        { Title: 'Communications Manager', roleId: 'communications-manager', roleName: 'Communications Manager',
          roleDescription: 'May approve new access and removals.', requestTypes: 'New access; Removal', platforms: '*' },
        { Title: 'Platform Admin', roleId: 'platform-admin', roleName: 'Platform Admin',
          roleDescription: 'May approve credential rotations.', requestTypes: 'Rotation', platforms: '*' },
      ],
    },
    AA_Settings: {
      keyField: 'settingKey',
      rows: [
        ['defaultRotationDays', '90', 'Rotation interval in days when an export has lastRotated but no nextDue.'],
        ['platformRotationDays', '{}', 'JSON map platform -> days, e.g. {"X": 60, "LinkedIn": 90}. Overrides defaultRotationDays.'],
        ['dueSoonDays', '30', 'Upper bound of the "month" bucket (rotations and expiring access).'],
        ['warnDays', '7', 'Upper bound of the "week" bucket. Reminder mails list rotations due within this many days.'],
        ['staleAfterDays', '7', 'An export source is stale if its latest import is older than this.'],
        ['requiredApprovals', '1', '1 = first approver to respond decides; 2 = everyone assigned must approve.'],
        ['teamEmails', '', 'Semicolon-separated team mailbox(es) for the daily reminder. Empty = all e-mails in AA_People.'],
        ['source.rotation', sourceDefault('rotation', ['account', 'platform', 'spokesperson', 'owner', 'lastRotated', 'nextDue', 'status', 'sourceRef']),
          'Import mapping for AA_Imports/rotation: mapping = field -> column header in the export file.'],
        ['source.request', sourceDefault('request', ['requestId', 'account', 'platform', 'requestType', 'requestedFor', 'requestedBy', 'requestedAt', 'status', 'approver', 'dueBy']),
          'Import mapping for AA_Imports/request. statusMap = exact raw value -> pending/approved/rejected/done/other.'],
        ['source.access', sourceDefault('access', ['person', 'account', 'platform', 'accessRole', 'grantedAt', 'expiresAt', 'grantedBy']),
          'Import mapping for AA_Imports/access.'],
      ].map(([k, v, d]) => ({ Title: k, settingKey: k, settingValue: v, settingDescription: d })),
    },
  };

  // ---------------------------------------------------------------- helpers
  const log = {
    step: (m) => console.log('%c▶ ' + m, 'font-weight:bold;color:#0C7EC6'),
    ok: (m) => console.log('%c  ✔ ' + m, 'color:#6F7A1A'),
    skip: (m) => console.log('%c  – ' + m, 'color:#777'),
    warn: (m) => console.warn('  ! ' + m),
    err: (m) => console.error('  ✖ ' + m),
  };
  const summary = [];
  const note = (list, what, result) => summary.push({ list, what, result });

  function detectSiteUrl() {
    const ctx = window._spPageContextInfo;
    if (ctx && ctx.webAbsoluteUrl) return ctx.webAbsoluteUrl.replace(/\/$/, '');
    const m = location.pathname.match(/^\/(sites|teams)\/[^/]+/i);
    return location.origin + (m ? m[0] : '');
  }
  const SITE = detectSiteUrl();

  let digestCache = { value: null, at: 0 };
  async function getDigest() {
    if (digestCache.value && Date.now() - digestCache.at < 15 * 60 * 1000) return digestCache.value;
    const res = await fetch(SITE + '/_api/contextinfo', {
      method: 'POST',
      headers: { Accept: 'application/json;odata=verbose' },
      credentials: 'same-origin',
    });
    if (!res.ok) throw new Error('Could not get a request digest (HTTP ' + res.status + '). Are you signed in to this site?');
    const json = await res.json();
    digestCache = { value: json.d.GetContextWebInformation.FormDigestValue, at: Date.now() };
    return digestCache.value;
  }

  function errorText(body) {
    try {
      const j = JSON.parse(body);
      return (j.error && j.error.message && (j.error.message.value || j.error.message)) || body;
    } catch (e) {
      return String(body).slice(0, 300);
    }
  }

  async function sp(method, path, body) {
    const headers = { Accept: 'application/json;odata=verbose' };
    let httpMethod = method;
    if (method !== 'GET') {
      headers['X-RequestDigest'] = await getDigest();
      headers['Content-Type'] = 'application/json;odata=verbose';
    }
    if (method === 'MERGE') {
      httpMethod = 'POST';
      headers['X-HTTP-Method'] = 'MERGE';
      headers['IF-MATCH'] = '*';
    }
    const res = await fetch(SITE + path, {
      method: httpMethod,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(method + ' ' + path + ' -> HTTP ' + res.status + ': ' + errorText(text));
    return text ? JSON.parse(text).d : null;
  }

  const odataStr = (s) => String(s).replace(/'/g, "''");
  const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // The field is created with DisplayName = internal name (so SharePoint keeps the
  // internal name exactly), then renamed to the friendly title in a second call.
  function fieldXml(fd) {
    const attrs = ['Name="' + fd.name + '"', 'StaticName="' + fd.name + '"', 'DisplayName="' + fd.name + '"'];
    let inner = '';
    switch (fd.type) {
      case 'Text':
        attrs.unshift('Type="Text"');
        attrs.push('MaxLength="255"');
        break;
      case 'Note':
        attrs.unshift('Type="Note"');
        attrs.push('NumLines="6"', 'RichText="FALSE"');
        break;
      case 'Date':
        attrs.unshift('Type="DateTime"');
        attrs.push('Format="DateOnly"');
        break;
      case 'DateTime':
        attrs.unshift('Type="DateTime"');
        attrs.push('Format="DateTime"');
        break;
      case 'Choice':
      case 'MultiChoice':
        attrs.unshift('Type="' + fd.type + '"');
        if (fd.type === 'Choice') attrs.push('Format="Dropdown"');
        attrs.push('FillInChoice="' + (fd.fillIn ? 'TRUE' : 'FALSE') + '"');
        if (fd.defaultValue) inner += '<Default>' + xmlEsc(fd.defaultValue) + '</Default>';
        inner += '<CHOICES>' + fd.choices.map((c) => '<CHOICE>' + xmlEsc(c) + '</CHOICE>').join('') + '</CHOICES>';
        break;
      case 'Number':
        attrs.unshift('Type="Number"');
        attrs.push('Decimals="0"', 'Min="0"');
        break;
      case 'Boolean':
        attrs.unshift('Type="Boolean"');
        inner += '<Default>' + (fd.defaultValue ? '1' : '0') + '</Default>';
        break;
      default:
        throw new Error('Unknown field type ' + fd.type);
    }
    if (fd.required) attrs.push('Required="TRUE"');
    return '<Field ' + attrs.join(' ') + '>' + inner + '</Field>';
  }

  // ---------------------------------------------------------------- operations
  async function getList(title) {
    const r = await sp('GET', "/_api/web/lists?$filter=Title eq '" + odataStr(title) + "'" +
      '&$select=Id,Title,BaseTemplate,ListItemEntityTypeFullName,RootFolder/ServerRelativeUrl&$expand=RootFolder');
    return r.results[0] || null;
  }

  async function ensureList(title, description, baseTemplate) {
    let list = await getList(title);
    if (list) {
      log.skip(title + ' exists – kept as is, checking columns');
      note(title, 'list', 'exists');
      return { list, created: false };
    }
    if (CONFIG.dryRun) {
      log.ok('[dry run] would create ' + title);
      note(title, 'list', 'dry run');
      return { list: null, created: true };
    }
    await sp('POST', '/_api/web/lists', {
      __metadata: { type: 'SP.List' },
      BaseTemplate: baseTemplate,
      Title: title,
      Description: description,
    });
    list = await getList(title);
    log.ok('created ' + title);
    note(title, 'list', 'created');
    return { list, created: true };
  }

  const listPath = (list) => "/_api/web/lists(guid'" + list.Id + "')";

  async function prepareTitleColumn(list) {
    // Title stays (it opens the item in views) but is renamed "Label" and made optional.
    const t = await sp('GET', listPath(list) + "/fields/getbyinternalnameortitle('Title')?$select=Title,Required");
    if (t.Title === 'Label' && t.Required === false) return;
    await sp('MERGE', listPath(list) + "/fields/getbyinternalnameortitle('Title')", {
      __metadata: { type: 'SP.Field' }, Title: 'Label', Required: false,
    });
    log.ok('Title column -> "Label", not required');
  }

  async function ensureFields(list, def) {
    const existing = await sp('GET', listPath(list) + '/fields?$select=InternalName,Title,Indexed,EnforceUniqueValues&$top=500');
    const byName = {};
    existing.results.forEach((f) => { byName[f.InternalName] = f; });

    for (const fd of def.fields) {
      const fieldUrl = listPath(list) + "/fields/getbyinternalnameortitle('" + fd.name + "')";
      let f = byName[fd.name];
      if (f) {
        log.skip('column ' + fd.name + ' exists');
        note(def.title, 'column ' + fd.name, 'exists');
      } else {
        await sp('POST', listPath(list) + '/fields/createfieldasxml', {
          parameters: {
            __metadata: { type: 'SP.XmlSchemaFieldCreationInformation' },
            SchemaXml: fieldXml(fd),
            Options: 12, // AddFieldInternalNameHint (8) + AddToAllContentTypes (4)
          },
        });
        f = await sp('GET', fieldUrl + '?$select=InternalName,Title,Indexed,EnforceUniqueValues');
        if (f.InternalName !== fd.name) {
          log.warn('column created with internal name "' + f.InternalName + '" instead of "' + fd.name + '" – flows must use the real name');
        }
        if (fd.title && fd.title !== fd.name) {
          await sp('MERGE', fieldUrl, { __metadata: { type: 'SP.Field' }, Title: fd.title });
        }
        log.ok('column ' + fd.name + ' (' + fd.type + ') created');
        note(def.title, 'column ' + fd.name, 'created');
      }
      // Additive only: switch on index / uniqueness where the schema asks for it.
      if (fd.indexed && !f.Indexed) {
        await sp('MERGE', fieldUrl, { __metadata: { type: 'SP.Field' }, Indexed: true });
        log.ok('column ' + fd.name + ' indexed');
      }
      if (fd.unique && !f.EnforceUniqueValues) {
        try {
          await sp('MERGE', fieldUrl, { __metadata: { type: 'SP.Field' }, Indexed: true, EnforceUniqueValues: true });
          log.ok('column ' + fd.name + ' set to unique values');
        } catch (e) {
          log.warn('could not enforce unique values on ' + fd.name + ' (existing duplicates?): ' + e.message);
        }
      }
    }
  }

  async function ensureDefaultView(list, def, listCreated) {
    const view = await sp('GET', listPath(list) + '/DefaultView?$select=Id,Title,ViewQuery');
    const vf = await sp('GET', listPath(list) + '/DefaultView/ViewFields');
    const present = vf.Items.results.slice();
    const missing = def.view.filter((n) => present.indexOf(n) === -1);
    for (const name of missing) {
      await sp('POST', listPath(list) + "/DefaultView/ViewFields/addviewfield('" + name + "')");
    }
    if (missing.length) {
      log.ok('default view "' + view.Title + '": added ' + missing.join(', '));
      note(def.title, 'view', 'added ' + missing.length + ' columns');
    } else {
      log.skip('default view already shows all columns');
    }
    // Sort order: only set on a fresh list or when the view is still sorted by ID only.
    const untouched = !view.ViewQuery || /^<OrderBy><FieldRef Name="ID"\s*\/><\/OrderBy>$/i.test(view.ViewQuery.trim());
    if (def.orderBy && (listCreated || untouched)) {
      const q = '<OrderBy><FieldRef Name="' + def.orderBy.field + '" Ascending="' +
        (def.orderBy.ascending ? 'TRUE' : 'FALSE') + '" /></OrderBy>';
      await sp('MERGE', listPath(list) + "/Views(guid'" + view.Id + "')", { __metadata: { type: 'SP.View' }, ViewQuery: q });
      log.ok('default view sorted by ' + def.orderBy.field);
    }
  }

  async function ensureQuickLaunch(list, title) {
    if (CONFIG.addToQuickLaunch.indexOf(title) === -1) return;
    const l = await sp('GET', listPath(list) + '?$select=OnQuickLaunch');
    if (!l.OnQuickLaunch) {
      await sp('MERGE', listPath(list), { __metadata: { type: 'SP.List' }, OnQuickLaunch: true });
      log.ok('added to site navigation');
    }
  }

  async function seedList(list, title) {
    const seed = SEED[title];
    if (!seed || !CONFIG.seedDefaults) return;
    for (const row of seed.rows) {
      const key = row[seed.keyField];
      const found = await sp('GET', listPath(list) + "/items?$select=Id&$filter=" + seed.keyField + " eq '" + odataStr(key) + "'");
      if (found.results.length) {
        log.skip('seed row ' + key + ' exists');
        continue;
      }
      await sp('POST', listPath(list) + '/items', Object.assign({ __metadata: { type: list.ListItemEntityTypeFullName } }, row));
      log.ok('seeded ' + key);
      note(title, 'seed ' + key, 'created');
    }
  }

  async function ensureImportLibrary(webServerRelativeUrl) {
    const title = CONFIG.importLibrary;
    log.step(title + ' (document library for the import flow)');
    const { list } = await ensureList(title, 'Access Approvals – drop export files into rotation/, request/ or access/.', 101);
    if (!list) return;
    const root = list.RootFolder.ServerRelativeUrl;
    const sub = await sp('GET', listPath(list) + '/RootFolder/Folders?$select=Name');
    const names = sub.results.map((f) => f.Name.toLowerCase());
    for (const folder of CONFIG.importFolders) {
      if (names.indexOf(folder.toLowerCase()) !== -1) {
        log.skip('folder ' + folder + ' exists');
        continue;
      }
      await sp('POST', '/_api/web/folders', { __metadata: { type: 'SP.Folder' }, ServerRelativeUrl: root + '/' + folder });
      log.ok('folder ' + folder + ' created');
      note(title, 'folder ' + folder, 'created');
    }
    if (root.toLowerCase() !== (webServerRelativeUrl.replace(/\/$/, '') + '/' + title).toLowerCase()) {
      log.warn('library URL is ' + root + ' (flows must use this path)');
    }
  }

  // ---------------------------------------------------------------- main
  try {
    console.clear();
    log.step('Access Approvals – provisioning');
    const web = await sp('GET', '/_api/web?$select=Title,Url,ServerRelativeUrl');
    console.log('  Site: ' + web.Title + ' – ' + web.Url);

    const perms = await sp('GET', '/_api/web/effectiveBasePermissions');
    const MANAGE_LISTS = 0x800; // SP.PermissionKind.manageLists (bit 12, low word)
    if ((Number(perms.EffectiveBasePermissions.Low) & MANAGE_LISTS) === 0) {
      log.err('You lack the "Manage Lists" permission on this site (needed: Edit or Full control). Nothing was changed.');
      return;
    }
    const proceed = window.confirm('Create/complete the Access Approvals lists on:\n\n' + web.Title + '\n' + web.Url +
      (CONFIG.dryRun ? '\n\n(DRY RUN – nothing will be written)' : '') + '\n\nContinue?');
    if (!proceed) { log.warn('cancelled by user'); return; }

    for (const def of LISTS) {
      log.step(def.title);
      const { list, created } = await ensureList(def.title, def.description, 100);
      if (!list) continue; // dry run
      await prepareTitleColumn(list);
      await ensureFields(list, def);
      await ensureDefaultView(list, def, created);
      await ensureQuickLaunch(list, def.title);
      await seedList(list, def.title);
    }
    if (CONFIG.createImportLibrary) await ensureImportLibrary(web.ServerRelativeUrl);

    log.step('Done');
    console.table(summary.filter((s) => s.result !== 'exists'));
    console.log('Next: apply the JSON files in formatting/, then build the flows in power-automate/.');
  } catch (e) {
    log.err(e.message);
    console.error(e);
    console.log('Nothing is rolled back. Fix the cause and run the script again – finished parts are skipped.');
  }
})();
