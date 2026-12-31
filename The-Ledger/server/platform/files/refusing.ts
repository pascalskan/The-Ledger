import { FilesUnavailableError } from "./errors";
import type { PlatformFileStorage } from "./types";

/** Every operation and every request is `503 FILES_UNAVAILABLE`. It never touches a disk. */
export function createRefusingFileStorage(): PlatformFileStorage {
  const refuse = async (): Promise<never> => {
    throw new FilesUnavailableError();
  };
  return Object.freeze<PlatformFileStorage>({
    signUpload: refuse,
    signDownload: refuse,
    copy: refuse,
    copyWithoutMetadata: refuse,
    inspect: refuse,
    delete: refuse,
    route: (req, res, next) => {
      if (req.method === "PUT") res.setHeader("Connection", "close");
      next(new FilesUnavailableError());
    },
  });
}
