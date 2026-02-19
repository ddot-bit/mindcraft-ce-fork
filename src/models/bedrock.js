import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { getKey, hasKey } from '../utils/keys.js';
import { strictFormat } from '../utils/text.js';

/**
 * AWS Bedrock model provider
 * 
 * Provides access to foundation models through AWS Bedrock including:
 * - Anthropic Claude models
 * - Meta Llama models
 * - Amazon Titan models
 * - AI21 Labs Jamba models
 * - Cohere Command models
 * 
 * Requires AWS credentials (Access Key ID and Secret Access Key)
 * and appropriate IAM permissions to invoke Bedrock models.
 */
export class Bedrock {
    static prefix = 'bedrock';

    constructor(model_name, url, params) {
        this.model_name = model_name;
        this.params = params;

        // AWS region from URL parameter or environment variable
        const region = url || (hasKey('AWS_REGION') ? getKey('AWS_REGION') : 'us-east-1');

        // Initialize Bedrock client with credentials
        const clientConfig = {
            region: region
        };

        // Add credentials if available
        if (hasKey('AWS_ACCESS_KEY_ID') && hasKey('AWS_SECRET_ACCESS_KEY')) {
            clientConfig.credentials = {
                accessKeyId: getKey('AWS_ACCESS_KEY_ID'),
                secretAccessKey: getKey('AWS_SECRET_ACCESS_KEY')
            };

            // Add session token if available (for temporary credentials)
            if (hasKey('AWS_SESSION_TOKEN')) {
                clientConfig.credentials.sessionToken = getKey('AWS_SESSION_TOKEN');
            }
        }
        // If credentials are not in keys.json, the SDK will use the default credential provider chain
        // (environment variables, ~/.aws/credentials, EC2 instance metadata, etc.)

        this.client = new BedrockRuntimeClient(clientConfig);
        this.region = region;

        console.log(`Initialized AWS Bedrock in region: ${region}`);
    }

    async sendRequest(turns, systemMessage) {
        let messages = strictFormat(turns);

        // Convert messages to Bedrock format
        messages = messages.map(msg => ({
            role: msg.role === 'assistant' ? 'assistant' : 'user',
            content: [{ text: msg.content }]
        }));

        let model = this.model_name || 'anthropic.claude-3-5-sonnet-20241022-v2:0';

        const params = {
            modelId: model,
            messages: messages,
            inferenceConfig: {
                maxTokens: 8192,
                temperature: 0.7,
                topP: 0.9,
                ...this.params
            }
        };

        // Add system message if provided
        if (systemMessage) {
            params.system = [{ text: systemMessage }];
        }

        let res = null;

        try {
            console.log(`Awaiting AWS Bedrock response from model ${model} in region ${this.region}...`);
            const command = new ConverseCommand(params);
            const response = await this.client.send(command);

            console.log('Received.');

            // Extract text from response
            if (response.output?.message?.content) {
                const content = response.output.message.content;
                res = content.map(item => item.text || '').join('');
            } else {
                res = 'No response from AWS Bedrock.';
            }
        }
        catch (err) {
            console.error('AWS Bedrock Error:', err);

            if (err.name === 'ValidationException') {
                console.log(`Validation error: ${err.message}`);
                res = 'AWS Bedrock validation error. Check your model ID and parameters.';
            } else if (err.name === 'ResourceNotFoundException') {
                console.log(`Model not found: ${model}`);
                res = `AWS Bedrock model not found: ${model}. Check if the model is available in ${this.region}.`;
            } else if (err.name === 'AccessDeniedException') {
                console.log('Access denied to AWS Bedrock');
                res = 'AWS Bedrock access denied. Check your AWS credentials and IAM permissions.';
            } else if (err.name === 'ThrottlingException') {
                console.log('AWS Bedrock rate limit exceeded');
                res = 'AWS Bedrock rate limit exceeded. Please try again later.';
            } else if (err.message?.includes('Context length exceeded') && turns.length > 1) {
                console.log('Context length exceeded, trying again with shorter context.');
                return await this.sendRequest(turns.slice(1), systemMessage);
            } else {
                res = 'My brain disconnected, try again.';
            }
        }

        return res;
    }

    async sendVisionRequest(turns, systemMessage, imageBuffer) {
        let messages = strictFormat(turns);

        // Convert messages to Bedrock format and add image to the last user message
        messages = messages.map((msg, index) => {
            const bedrockMsg = {
                role: msg.role === 'assistant' ? 'assistant' : 'user',
                content: [{ text: msg.content }]
            };

            // Add image to the last user message
            if (index === messages.length - 1 && bedrockMsg.role === 'user' && imageBuffer) {
                bedrockMsg.content.push({
                    image: {
                        format: 'jpeg',
                        source: {
                            bytes: imageBuffer
                        }
                    }
                });
            }

            return bedrockMsg;
        });

        let model = this.model_name || 'anthropic.claude-3-5-sonnet-20241022-v2:0';

        const params = {
            modelId: model,
            messages: messages,
            inferenceConfig: {
                maxTokens: 8192,
                temperature: 0.7,
                topP: 0.9,
                ...this.params
            }
        };

        if (systemMessage) {
            params.system = [{ text: systemMessage }];
        }

        try {
            console.log(`Awaiting AWS Bedrock vision response from model ${model}...`);
            const command = new ConverseCommand(params);
            const response = await this.client.send(command);

            console.log('Received.');

            if (response.output?.message?.content) {
                const content = response.output.message.content;
                return content.map(item => item.text || '').join('');
            }
            return 'No response from AWS Bedrock.';
        }
        catch (err) {
            if (err.message?.includes('does not support image input')) {
                console.log(err);
                return 'Vision is only supported by certain models (Claude 3+ models).';
            }
            console.error('AWS Bedrock Vision Error:', err);
            return 'My brain disconnected, try again.';
        }
    }

    async embed(text) {
        // Use Bedrock's embedding models (Titan, Cohere)
        const model = this.model_name || 'amazon.titan-embed-text-v2:0';

        try {
            // Titan embedding models use InvokeModel (not Converse API)
            const { InvokeModelCommand } = await import('@aws-sdk/client-bedrock-runtime');

            let requestBody;

            // Different embedding models have different request formats
            if (model.includes('amazon.titan-embed')) {
                // Amazon Titan Embeddings
                requestBody = {
                    inputText: text
                };
            } else if (model.includes('cohere.embed')) {
                // Cohere Embed models
                requestBody = {
                    texts: [text],
                    input_type: 'search_document'
                };
            } else {
                throw new Error(`Unsupported embedding model: ${model}. Use amazon.titan-embed-* or cohere.embed-* models.`);
            }

            const command = new InvokeModelCommand({
                modelId: model,
                contentType: 'application/json',
                accept: 'application/json',
                body: JSON.stringify(requestBody)
            });

            const response = await this.client.send(command);
            const responseBody = JSON.parse(new TextDecoder().decode(response.body));

            // Extract embedding based on model type
            if (model.includes('amazon.titan-embed')) {
                return responseBody.embedding;
            } else if (model.includes('cohere.embed')) {
                return responseBody.embeddings[0];
            }

            throw new Error('Unexpected response format from embedding model');
        } catch (err) {
            console.error('AWS Bedrock Embedding Error:', err);
            throw new Error(`Failed to generate embedding: ${err.message}`);
        }
    }
}
