const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const session = require('express-session');
const path = require('path');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

// Import Models
const User = require('./models/User.js');
const Message = require('./models/Message.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const saltRounds = 10;

// Database Connection
mongoose.connect('mongodb://127.0.0.1:27017/chatAppDB')
    .then(() => console.log('Connected to MongoDB Successfully'))
    .catch(err => console.error('MongoDB Connection Error:', err));

// Middleware
app.set('view engine', 'ejs');
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({ 
    secret: 'chat-secret-key', 
    resave: false, 
    saveUninitialized: false 
}));

// --- Routes ---
app.get('/', (req, res) => {
  const message = req.session.message ?? null;
  req.session.message = null;
  res.render('login', { message });
});
app.get('/signup', (req, res) => res.render('signup'));

// Signup Logic
app.post('/signup', async (req, res) => {
    try {
        const { username, email, password } = req.body;
        const hashedPassword = await bcrypt.hash(password, saltRounds);
        const user = new User({ username, email, password: hashedPassword });
        await user.save();
        res.redirect('/');
    } catch (err) {
        res.status(400).send("Error creating account: " + err.message);
    }
});

// Login Logic
app.post('/login', async (req, res) => {
    const user = await User.findOne({ email: req.body.email });
    const match = await bcrypt.compare(req.body.password, user.password);
    if (user && match) {
        req.session.userId = user._id;
        req.session.username = user.username;
        res.redirect('/chats');
    } else {
        req.session.message = "Invalid email or password";
        res.redirect('/');
    }
});

app.get('/chats', async (req, res) => {
    if (!req.session.userId) return res.redirect('/');
    const user = await User.findById(req.session.userId);
    const otherUsers = await User.find({ _id: { $ne: user._id } });
    res.render('dashboard', { user, otherUsers, activeReceiver: null, chatHistory: [] });
});

app.get('/dashboard/:id', async (req, res) => {
    if (!req.session.userId) return res.redirect('/');
    
    const userId = req.session.userId;
    const receiverId = req.params.id;

    // Mark as read immediately on open
    await Message.updateMany({ sender: receiverId, receiver: userId, status: { $ne: 'read' } }, { $set: { status: 'read' } });

    const user = await User.findById(userId);
    const otherUsers = await User.find({ _id: { $ne: userId } });
    const activeReceiver = await User.findById(receiverId);
    
    const chatHistory = await Message.find({
        $or: [
            { sender: userId, receiver: receiverId },
            { sender: receiverId, receiver: userId }
        ]
    }).sort({ createdAt: 1 });

    res.render('dashboard', { user, otherUsers, activeReceiver, chatHistory });
});

// --- Socket.io Real-time Logic ---

let onlineUsers = {}; // Stores { userId: socketId }

io.on('connection', (socket) => {
    
    socket.on('user-online', async (userId) => {
        onlineUsers[userId] = socket.id;
        await User.findByIdAndUpdate(userId, { status: 'online' });
        
        // Mark all messages sent to this user as delivered
        await Message.updateMany(
            { receiver: userId, status: 'sent' }, 
            { $set: { status: 'delivered' } }
        );
        
        io.emit('update-status', { userId, status: 'online' });
    });

    socket.on('send-message', async (data) => {
        const { senderId, receiverId, msg } = data;

        // Save message to MongoDB
        const newMessage = new Message({
            sender: senderId,
            receiver: receiverId,
            content: msg,
            status: onlineUsers[receiverId] ? 'delivered' : 'sent'
        });
        await newMessage.save();

        // Emit to receiver if they are online
        const receiverSocket = onlineUsers[receiverId];
        if (receiverSocket) {
            io.to(receiverSocket).emit('receive-message', {
                senderId,
                msg,
                messageId: newMessage._id,
                timestamp: new Date().toLocaleTimeString()
            });
        }
    });

    socket.on('mark-as-read', async (data) => {
        const { senderId, receiverId } = data;
        
        // Update messages from senderId to receiverId that are not yet read
        await Message.updateMany(
            { sender: senderId, receiver: receiverId, status: { $ne: 'read' } }, 
            { $set: { status: 'read' } }
        );
        
        // Notify the sender that their messages have been read
        const senderSocket = onlineUsers[senderId];
        if (senderSocket) {
            io.to(senderSocket).emit('messages-seen', { by: receiverId });
        }
    });

    socket.on('disconnect', async () => {
        const userId = Object.keys(onlineUsers).find(key => onlineUsers[key] === socket.id);
        if (userId) {
            delete onlineUsers[userId];
            await User.findByIdAndUpdate(userId, { status: 'offline' });
            io.emit('update-status', { userId, status: 'offline' });
        }
    });
});

server.listen(3000, () => console.log('Server running on http://localhost:3000'));