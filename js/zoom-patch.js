// Zoom patch data (PTCF) and backup files: now in msplus-kit
// (vendor/msplus-kit/src/patch.js and backup.js). New backups are written as
// "msplus.patch-backup"; old "bassfxgen.zoom-backup" files still open.
export * from '../vendor/msplus-kit/src/patch.js';
export {
  BACKUP_FORMAT, BACKUP_VERSION, LEGACY_BACKUP_FORMATS, hexToBytes, makeBackup, isPatchBackup, readBackup,
} from '../vendor/msplus-kit/src/backup.js';
