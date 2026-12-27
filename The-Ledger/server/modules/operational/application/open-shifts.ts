// "No shift in progress" (§4.2): the one place. There is no shift until part 3.3, which answers it from
// the shift table, after the job's lock.

export const shiftInProgress = async (): Promise<boolean> => false;
