// Fixture for scripts/checks/check-table-owners.js (test/ops/structure-rules.test.js).
const OWNERS = {
  'src/low': ['low_rows', 'gone_table'],
  'src/high': ['high_rows'],
};
const READ_EXCEPTIONS_MAX = 2;
const READ_EXCEPTIONS = [
  { file: 'src/high/repository/listed.ts', tables: ['low_rows'], reason: 'fixture: a listed read' },
  { file: 'src/high/repository/listed.ts', tables: ['high_rows'], reason: 'fixture: a stale entry' },
];
const DYNAMIC_WRITES = [];
const WRITE_EXCEPTIONS_MAX = 0;
const WRITE_EXCEPTIONS = [];
module.exports = {
  OWNERS,
  READ_EXCEPTIONS,
  READ_EXCEPTIONS_MAX,
  DYNAMIC_WRITES,
  WRITE_EXCEPTIONS,
  WRITE_EXCEPTIONS_MAX,
};
