import { execSync } from 'child_process';
import chalk from 'chalk';
import { createLogger } from '../observability/logger.js';

const logger = createLogger('gcp.billing');

export function checkGcpBillingUsage() {
  try {
    // Attempt to get the current project
    console.log(chalk.cyan('Checking GCP Project...'));
    const projectOutput = execSync('gcloud config get-value project', { encoding: 'utf-8' }).trim();
    if (!projectOutput) {
      console.log(chalk.red('No GCP project is set. Please ensure gcloud is initialized.'));
      return;
    }
    console.log(chalk.green(`Current Project: ${projectOutput}`));

    // Check billing info
    console.log(chalk.cyan('\\nChecking GCP Billing Information...'));
    try {
      const billingOutput = execSync(`gcloud beta billing projects describe ${projectOutput}`, { encoding: 'utf-8' }).trim();
      console.log(chalk.white(billingOutput));
    } catch (e: any) {
      logger.warn('Failed to retrieve billing info. You might lack billing.resourceAssociations.list permissions.');
      console.log(chalk.yellow('Billing describe failed. Make sure your account has billing viewer permissions.'));
    }

    // Check Instances
    console.log(chalk.cyan('\\nListing Active Compute Instances (Cost Drivers):'));
    try {
      const instancesOutput = execSync(`gcloud compute instances list --project=${projectOutput}`, { encoding: 'utf-8' }).trim();
      if (instancesOutput) {
        console.log(chalk.white(instancesOutput));
      } else {
        console.log(chalk.gray('No active compute instances found.'));
      }
    } catch (e: any) {
      logger.warn('Failed to list compute instances.');
      console.log(chalk.yellow('Could not list compute instances. Check permissions.'));
    }
  } catch (error: any) {
    logger.error('Error running GCP billing check', error);
    console.log(chalk.red('An error occurred while verifying GCP details: ' + error.message));
  }
}
