// Workers and provider adapters share one async context, including nested stage deadlines.
export { currentJobSignal, runWithJobSignal } from "../processing-contracts/job-signal.js"
