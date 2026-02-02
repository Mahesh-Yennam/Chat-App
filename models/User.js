const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
    username: { 
        type: String, 
        required: true, 
        unique: true 
    },
    email: { 
        type: String, 
        required: true, 
        unique: true 
    },
    password: { 
        type: String, 
        required: true 
    },
    avatarColor: { 
        type: String, 
        default: '#007bff' // Default blue
    },
    status: { 
        type: String, 
        enum: ['online', 'offline'], 
        default: 'offline' 
    }
}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);