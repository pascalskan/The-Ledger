import { AppError } from "../errors/app-error";

/** Production until Phase 9, the worker and scripts: there is nowhere to keep a file. */
export class FilesUnavailableError extends AppError {
  constructor() {
    super("FILES_UNAVAILABLE", 503, "File storage is not available.");
  }
}

/**
 * A failure inside an adapter. The message is fixed text and there is no `cause`: the file system's
 * own errors name paths, and the error serializer logs messages.
 */
export class FileStorageError extends Error {
  constructor(problem: string) {
    super(`File storage: ${problem}`);
    this.name = "FileStorageError";
  }
}
