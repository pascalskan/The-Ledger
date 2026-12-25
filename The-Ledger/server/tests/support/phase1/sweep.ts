/**
 * What no captured line of a Phase 1 gate test may hold, besides the markers and tokens the tests register as they
 * make them (spec G1-70): the database URLs and their passwords, and the company names, contact details and reasons
 * that the fixtures and tests write as plain text. Importing this file registers them; the harness imports it.
 */
import { forbidInLogs } from '../log-capture.ts';
import { testUrls, urlParts } from '../test-env.ts';

const urls = Object.values(testUrls());

forbidInLogs(
  ...urls,
  ...urls.map((url) => urlParts(url).password).filter((password) => password.length >= 12),
  // the password of the made-up URLs the tests use
  'gate-fake-password',
  // company names of the fixtures and the tests
  'Gate company ',
  'Gate Company ',
  'Gate Demo Company',
  'Gate Trading Ltd',
  'Gate Refused',
  'Acme Trading',
  // contact details and addresses the tests send as they are
  'office@acme.example',
  '1 High Street',
  '+44 (0)113 496',
  'https://acme.example',
  // reasons and operators
  'gate reason',
  'Gate Operator',
);
