import { buildPartyDuesFooter } from './services/htmlPrintPdfService';
console.log(buildPartyDuesFooter('<!doctype html><html data-clotex-doc="party-dues-a4" data-report-date="06-12-2026" data-page-label="صفحة" data-of-label="من">')?.slice(0,260));
console.log(buildPartyDuesFooter('<html>'));
process.exit(0);
