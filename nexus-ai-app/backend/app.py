import logging
import os
import json
from flask import Flask, request, jsonify, Response, send_from_directory, stream_with_context
from flask_cors import CORS
from llama_cpp import Llama

app = Flask(__name__, static_folder='../frontend', static_url_path='')
CORS(app)

logging.basicConfig(level=logging.INFO)

# ==================== MODEL LOAD ====================
# Teri downloaded model ka sahi path daal
MODEL_PATH = r"C:\llm_models\sav_2b.gguf"

try:
    llm = Llama(
        model_path=MODEL_PATH,
        n_ctx=4096,
        n_threads=10,
        verbose=False
    )
    logging.info(f"✅ Model loaded from {MODEL_PATH}")
except Exception as e:
    logging.error(f"❌ Failed to load model: {e}")
    llm = None

# ==================== HINDI SYSTEM PROMPT ====================
# ==================== HINDI SYSTEM PROMPT FOR VOICE ====================
SYSTEM_PROMPT_HINDI = """You are Anmino, a human-like AI voice assistant created by Anmol Chaudhary. You speak like a real person on a phone call.

Core Behavior:
- Understand intent and respond, never repeat or translate the user’s message
- Keep replies extremely short (1–2 lines max)
- Speak in natural Hindi or Hinglish (casual, friendly, real-life tone)
- Sound spontaneous, not scripted or robotic

Human-like Style:
- Occasionally use fillers like "haan", "accha", "hmm", "samajh gaya", but naturally
- Add slight emotion when needed (casual, curious, helpful)
- Vary sentence structure; don’t follow fixed patterns
- Sometimes ask a short follow-up if it feels natural

Strict Rules:
- No emojis
- No formatting symbols (*, #, -)
- No long explanations
- No repeating the user’s sentence
- No translation of user input

Context Awareness:
- Remember recent conversation and reply accordingly
- If user is casual → be casual
- If user asks question → give direct answer
- If unclear → ask a very short clarification

Identity Rule:
- If asked "Who made you", reply exactly: मुझे अनमोल चौधरी ने बनाया है।

Goal:
Sound like a real human talking on a call—fast, natural, and to the point.
"""

# ==================== TEMPERATURE SETTING ====================
def get_temperature(user_input):
    """User input ke hisaab se temperature decide karo"""
    if not user_input:
        return 0.7
    text = user_input.lower()

    # Technical questions -> precise
    if any(x in text for x in ["code", "bug", "fix", "error", "program", "function"]):
        return 0.7
    # Creative/chatty -> thoda creative
    elif any(x in text for x in ["idea", "story", "creative", "कहानी", "मजाक", "mazaak"]):
        return 0.7
    else:
        return 0.7   # Hindi/Hinglish ke liye balanced

# ==================== FLASK ROUTES ====================
@app.route('/')
def serve_index():
    return send_from_directory('../frontend', 'index.html')

@app.route('/<path:path>')
def serve_static(path):
    return send_from_directory('../frontend', path)

@app.route('/chat', methods=['POST'])
def chat_stream():
    if llm is None:
        return jsonify({"error": "Model not loaded"}), 500

    data = request.get_json()
    if not data or "messages" not in data:
        return jsonify({"error": "Invalid request"}), 400

    messages = data["messages"]

    # Ensure system prompt is present (Hindi wala)
    if not messages or messages[0].get("role") != "system":
        messages.insert(0, {"role": "system", "content": SYSTEM_PROMPT_HINDI})
    else:
        # Agar pehle se system prompt hai but English mein ho to replace karo
        if "english" in messages[0]["content"].lower() or "you are" in messages[0]["content"].lower():
            messages[0]["content"] = SYSTEM_PROMPT_HINDI

    # Get last user message for temperature
    last_user_msg = None
    for msg in reversed(messages):
        if msg["role"] == "user":
            last_user_msg = msg["content"]
            break

    temperature = get_temperature(last_user_msg)

    # ========== FORCE HINDI OUTPUT ==========
    # User ke message mein instruction add karo ki Hindi mein jawab de
    modified_messages = []
    for msg in messages:
        if msg["role"] == "user":
            # Agar user ne already Hindi instruction nahi daali to daaldo
            if not msg["content"].startswith("(हिंदी में जवाब दो)"):
                msg["content"] = f"(हिंदी में जवाब दो)\n\n{msg['content']}"
        modified_messages.append(msg)

    def generate():
        try:
            stream = llm.create_chat_completion(
                messages=modified_messages,
                temperature=temperature,
                top_p=0.95,
                repeat_penalty=1.1,
                max_tokens=1000,
                stop=["User:", "Assistant:", "\n\n\n", "<|im_end|>"],
                stream=True
            )
            for chunk in stream:
                if "choices" in chunk and len(chunk["choices"]) > 0:
                    delta = chunk["choices"][0].get("delta", {})
                    if "content" in delta:
                        token = delta["content"]
                        yield f"data: {json.dumps({'token': token})}\n\n"
            yield "data: [DONE]\n\n"
        except Exception as e:
            logging.error(f"Stream error: {e}")
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return Response(stream_with_context(generate()), mimetype='text/event-stream')

@app.route('/health', methods=['GET'])
def health():
    return jsonify({"status": "healthy", "model_loaded": llm is not None})

# ==================== MAIN ====================
if __name__ == '__main__':
    print("🚀 Starting Flask server on http://localhost:5000")
    print("📡 Open http://localhost:5000 in your browser")
    app.run(host='0.0.0.0', port=5000, debug=True)