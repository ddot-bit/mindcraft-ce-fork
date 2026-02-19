import OpenAIApi from 'openai';
import { getKey, hasKey } from '../utils/keys.js';
import { strictFormat } from '../utils/text.js';

/**
 * GitHub Copilot model provider
 * 
 * This provider connects to GitHub Copilot's models through a local proxy server.
 * You need to set up the copilot-api proxy first:
 * 
 * 1. Install: npm install -g copilot-api
 * 2. Start: copilot-api start
 * 3. The proxy will run at http://localhost:4141
 * 
 * Alternatively, you can use LiteLLM as described in the documentation.
 * 
 * Available models through Copilot include:
 * - claude-sonnet-4.5
 * - gpt-5-mini
 * - gpt-5
 * - o1-mini
 * - o1-preview
 */
export class GitHubCopilot {
    static prefix = 'github_copilot';

    constructor(model_name, url, params) {
        this.model_name = model_name;
        this.params = params;

        let config = {
            // Default to the copilot-api proxy endpoint
            baseURL: url || 'http://localhost:4141',
            // Use a dummy API key for the proxy (required by OpenAI client but not validated)
            apiKey: hasKey('GITHUB_COPILOT_TOKEN') ? getKey('GITHUB_COPILOT_TOKEN') : 'sk-dummy'
        };

        this.openai = new OpenAIApi(config);
    }

    async sendRequest(turns, systemMessage, stop_seq = '***') {
        let messages = strictFormat(turns);
        messages = messages.map(message => {
            message.content += stop_seq;
            return message;
        });

        // Default to claude-sonnet-4.5 as it's one of the best models available through Copilot
        let model = this.model_name || "claude-sonnet-4.5";

        let res = null;

        try {
            console.log(`Awaiting GitHub Copilot response from model ${model}...`)
            const response = await this.openai.chat.completions.create({
                model: model,
                messages: [
                    { role: 'system', content: systemMessage },
                    ...messages
                ],
                ...this.params
            });
            console.log('Received.')

            if (response.choices && response.choices.length > 0) {
                res = response.choices[0].message.content;
                let stop_seq_index = res.indexOf(stop_seq);
                res = stop_seq_index === -1 ? res : res.slice(0, stop_seq_index);
            } else {
                res = 'No response from GitHub Copilot.';
            }
        }
        catch (err) {
            if ((err.message?.includes('Context length exceeded') ||
                err.message?.includes('context_length_exceeded') ||
                err.code === 'context_length_exceeded') && turns.length > 1) {
                console.log('Context length exceeded, trying again with shorter context.');
                return await this.sendRequest(turns.slice(1), systemMessage, stop_seq);
            } else if (err.message?.includes('image_url') || err.message?.includes('vision')) {
                console.log(err);
                res = 'Vision is only supported by certain models.';
            } else if (err.code === 'ECONNREFUSED') {
                console.error('Connection refused. Make sure the copilot-api proxy is running:');
                console.error('  npm install -g copilot-api');
                console.error('  copilot-api start');
                res = 'Could not connect to GitHub Copilot proxy. Is it running?';
            } else {
                console.log(err);
                res = 'My brain disconnected, try again.';
            }
        }
        return res;
    }

    async sendVisionRequest(turns, systemMessage, imageBuffer) {
        const imageMessages = [...turns];
        imageMessages.push({
            role: "user",
            content: [
                {
                    type: "text",
                    text: systemMessage
                },
                {
                    type: "image_url",
                    image_url: {
                        url: `data:image/jpeg;base64,${imageBuffer.toString('base64')}`
                    }
                }
            ]
        });

        return this.sendRequest(imageMessages, systemMessage);
    }

    async embed(text) {
        // GitHub Copilot proxy may not support embeddings directly
        // This will attempt to use OpenAI's embedding endpoint through the proxy
        try {
            if (text.length > 8191)
                text = text.slice(0, 8191);

            const embedding = await this.openai.embeddings.create({
                model: this.model_name || "text-embedding-3-small",
                input: text,
                encoding_format: "float",
            });
            return embedding.data[0].embedding;
        } catch (err) {
            console.warn('GitHub Copilot embeddings not available:', err.message);
            throw new Error('Embeddings not supported by GitHub Copilot proxy. Use a different embedding model.');
        }
    }
}

// TTS is not supported through GitHub Copilot proxy
// Users should use the regular OpenAI provider for TTS functionality
