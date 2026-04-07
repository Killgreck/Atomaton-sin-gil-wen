import { authenticator } from 'otplib';
import qrcode from 'qrcode-terminal';
import chalk from 'chalk';

export async function displayTotpQr(accountName: string, issuer: string = 'AutomatonAgent') {
  console.log(chalk.cyan('Generating new TOTP secret...'));
  const secret = authenticator.generateSecret();
  const uri = authenticator.keyuri(accountName, issuer, secret);
  
  console.log(chalk.bold('Scan the following QR code with your iPhone (Google Authenticator / Authy):'));
  qrcode.generate(uri, { small: true }, (qrcodeMsg) => {
    console.log(qrcodeMsg);
  });
  
  console.log(chalk.cyan('Or enter this secret manually: '), chalk.bold.green(secret));
  console.log(chalk.yellow('Make sure to securely store this secret!'));
  
  return secret;
}

export function verifyTotp(token: string, secret: string): boolean {
  return authenticator.check(token, secret);
}
