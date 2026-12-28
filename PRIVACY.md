# Privacy Policy for Quick Sticky Notes

**Last updated:** December 28, 2026

Quick Sticky Notes ("the extension") is designed with privacy in mind. This policy explains what data the extension handles and how it is used.

## 1. Data Stored Locally
By default, Quick Sticky Notes operates entirely locally on your device. All of the following are stored using your browser's built-in storage (`chrome.storage`):
- Your notes and folder names
- Display preferences (such as active folder, visible note panes, and font size)
- Optional GitHub Gist sync settings (if you choose to configure sync), including your GitHub Personal Access Token (PAT) and Gist ID

This data remains on your device unless you explicitly enable GitHub Gist sync.

## 2. Optional GitHub Gist Sync
If you choose to enable cross-device syncing, you provide your own GitHub Personal Access Token (with `gist` scope / fine-grained Gists read & write access). When sync is enabled:
- Your notes and token are transmitted directly between your browser and GitHub's official API (`https://api.github.com/*`) over HTTPS.
- The extension uses your token solely to find, create, read, and update a private GitHub Gist in your own GitHub account.
- No data is sent to the developer's servers or any other third-party service.

GitHub's handling of your Gist data is governed by [GitHub's Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-privacy-statement).

## 3. Data Collection, Tracking, and Sharing
Quick Sticky Notes does **not**:
- Collect personally identifiable information, browsing history, location, or website content
- Use analytics, telemetry, cookies, or advertising SDKs
- Sell, rent, or transfer user data to third parties

## 4. Data Retention and Deletion
You can delete your data at any time:
- **Local data:** Disconnect sync inside the extension, clear extension storage, or uninstall the extension from Chrome.
- **Synced data:** Delete the corresponding private Gist in your GitHub account and revoke the Personal Access Token in your GitHub settings.

## 5. Changes to This Policy
If this policy changes in a future update, the updated version will be posted at this URL with a revised "Last updated" date.

## 6. Contact
If you have any questions about this Privacy Policy, please contact:
**lianshengleo@gmail.com**
